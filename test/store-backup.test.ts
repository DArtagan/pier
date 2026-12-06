// The copy of the store a daemon takes before its Durable upgrades the schema, and
// `pier restore`, which puts it back after going back to an older pier
// (src/host/store-backup.ts). Stores at an older schema are made with this Durable's own
// migrations, stopped short, then given a conversation, so each is what an older pier
// left. The daemon and `pier restore` run as the real CLI, as systemd starts them, with
// Claude Code out of reach (PI_CLAUDE_CODE_COMMAND=false): nothing here calls a model.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase, openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	backupBeforeUpgrade,
	backupsOf,
	CURRENT_SCHEMA,
	newerStoreHint,
	restore,
	schemaOf,
} from "../src/host/store-backup.ts";

const cli = resolve(import.meta.dirname, "..", "src", "host", "cli.ts");
let dir: string;
let state: string;
let store: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "pier-store-backup-"));
	state = join(dir, "state");
	await mkdir(state, { mode: 0o700 });
	store = join(state, "pier.sqlite");
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

/** A store at `schema`, as a Durable whose newest schema it was would leave it, with `marker` in it. */
async function storeAt(path: string, schema: number, marker = "before"): Promise<void> {
	const db = await openNodeSqliteDatabase(path);
	try {
		await applySqliteMigrations(db, SQLITE_MIGRATIONS.slice(0, schema));
	} finally {
		await db.close();
	}
	// Something of the old pier's to find again; not Durable's tables, which change shape.
	const raw = new DatabaseSync(path);
	raw.exec(`create table marker (text) ; insert into marker values ('${marker}')`);
	raw.close();
}

const markerOf = (path: string): string | undefined => {
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		return (db.prepare("select text from marker").get() as { text: string } | undefined)?.text;
	} finally {
		db.close();
	}
};

interface Ran {
	code: number | null;
	output: string;
}

/**
 * Run pier's CLI with `args` against this test's state; resolves with its exit and
 * output. Once its output contains `when`, `then` runs, and then it's stopped (SIGTERM,
 * as systemd does).
 */
function pier(args: string[], when?: string, then: () => Promise<unknown> = async () => {}): Promise<Ran> {
	return new Promise((done) => {
		const child = spawn(process.execPath, [cli, ...args], {
			env: {
				...process.env,
				PIER_STATE_DIR: state,
				PIER_SOCKET: join(dir, "pier.sock"),
				PI_CLAUDE_CODE_COMMAND: "false",
				PIER_SKILLS: "",
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		let output = "";
		let seen = false;
		const read = (chunk: Buffer) => {
			output += chunk;
			if (seen || when === undefined || !output.includes(when)) return;
			seen = true;
			void then().finally(() => child.kill("SIGTERM"));
		};
		child.stdout.on("data", read);
		child.stderr.on("data", read);
		child.on("exit", (code) => done({ code, output }));
	});
}

describe("the schema", () => {
	it("is read from a store Durable made, under the table name pier assumes", async () => {
		const storage = await openNodeSqliteStorage(store);
		await storage.close(BACKGROUND_CONTEXT);
		expect(schemaOf(store)).toBe(CURRENT_SCHEMA);
	});

	it("is none for a store not made yet", () => {
		expect(schemaOf(store)).toBeUndefined();
	});

	it("is older than this pier's, for the stores the tests make", () => {
		// The tests below need an older schema to exist; Durable 1.8.0's is 3.
		expect(CURRENT_SCHEMA).toBeGreaterThan(1);
	});
});

describe("the copy before an upgrade", () => {
	it("is made of a store at an older schema, and holds it as it was", async () => {
		await storeAt(store, CURRENT_SCHEMA - 1);
		const backup = backupBeforeUpgrade(store);
		expect(backup).toEqual({ path: `${store}.schema-${CURRENT_SCHEMA - 1}.bak`, schema: CURRENT_SCHEMA - 1 });
		expect(schemaOf(backup?.path ?? "")).toBe(CURRENT_SCHEMA - 1);
		expect(markerOf(backup?.path ?? "")).toBe("before");
	});

	it("isn't made of a store at this pier's schema, nor of no store", async () => {
		expect(backupBeforeUpgrade(store)).toBeUndefined();
		const storage = await openNodeSqliteStorage(store);
		await storage.close(BACKGROUND_CONTEXT);
		expect(backupBeforeUpgrade(store)).toBeUndefined();
		expect(backupsOf(store)).toEqual([]);
	});

	it("keeps the two newest", async () => {
		await Promise.all([1, 2, 3].map((schema) => writeFile(`${store}.schema-${schema}.bak`, "")));
		await storeAt(store, 1);
		backupBeforeUpgrade(store, 4);
		expect(backupsOf(store).map((backup) => backup.schema)).toEqual([3, 2]);
	});

	it("is taken by the daemon before its Durable migrates the store", async () => {
		await storeAt(store, CURRENT_SCHEMA - 1);
		const { output } = await pier(["daemon"], "listening on");
		expect(output).toContain(`upgrading the store from schema ${CURRENT_SCHEMA - 1} to ${CURRENT_SCHEMA}`);
		expect(schemaOf(store)).toBe(CURRENT_SCHEMA);
		expect(schemaOf(`${store}.schema-${CURRENT_SCHEMA - 1}.bak`)).toBe(CURRENT_SCHEMA - 1);
	});

	it("isn't taken, nor the store upgraded, by a daemon that finds another running", async () => {
		await storeAt(store, CURRENT_SCHEMA - 1);
		// Another daemon, as far as the socket says: an older pier's, still running on the store.
		const other = createServer();
		await new Promise<void>((listening) => other.listen(join(dir, "pier.sock"), listening));
		try {
			const { code, output } = await pier(["daemon"]);
			expect(output).toContain("already listening");
			expect(code).toBe(1);
		} finally {
			await new Promise((closed) => other.close(closed));
		}
		expect(schemaOf(store)).toBe(CURRENT_SCHEMA - 1);
		expect(backupsOf(store)).toEqual([]);
	});

	it("isn't taken again when the daemon next starts", async () => {
		await storeAt(store, CURRENT_SCHEMA - 1);
		await pier(["daemon"], "listening on");
		const { output } = await pier(["daemon"], "listening on");
		expect(output).not.toContain("upgrading the store");
		expect(backupsOf(store)).toHaveLength(1);
	});
});

describe("a store newer than this pier", () => {
	it("stops the daemon with what to do, and leaves the store alone", async () => {
		await storeAt(`${store}.schema-${CURRENT_SCHEMA}.bak`, CURRENT_SCHEMA);
		// A store a newer Durable migrated: this one's schema table, one step on.
		await storeAt(store, CURRENT_SCHEMA, "after");
		const raw = new DatabaseSync(store);
		raw.exec(`update durable_schema set version = ${CURRENT_SCHEMA + 1}`);
		raw.close();
		const { code, output } = await pier(["daemon"]);
		expect(code).toBe(1);
		expect(output).toContain("was upgraded by a newer pier");
		expect(output).toContain("pier restore");
		expect(schemaOf(store)).toBe(CURRENT_SCHEMA + 1);
	});

	it("says so when no copy is left", async () => {
		await storeAt(store, CURRENT_SCHEMA);
		expect(newerStoreHint(store, CURRENT_SCHEMA - 1)).toContain("No copy from before that upgrade is left");
	});
});

describe("pier restore", () => {
	it("puts the copy back, keeps the store it replaces, and drops the newer log", async () => {
		await storeAt(store, CURRENT_SCHEMA - 1);
		await pier(["daemon"], "listening on");
		// What the newer pier wrote after the upgrade, and a log beside it, as a live store has.
		const raw = new DatabaseSync(store);
		raw.exec("update marker set text = 'after'");
		raw.close();
		await writeFile(`${store}-wal`, "a newer log");
		await writeFile(`${store}-shm`, "");

		// The older pier: restore to the newest copy at or below its schema.
		const { from, replaced } = restore(store, CURRENT_SCHEMA - 1);
		expect(from.schema).toBe(CURRENT_SCHEMA - 1);
		expect(schemaOf(store)).toBe(CURRENT_SCHEMA - 1);
		expect(markerOf(store)).toBe("before");
		expect(existsSync(`${store}-wal`)).toBe(false);
		expect(existsSync(`${store}-shm`)).toBe(false);
		expect(replaced).toBe(`${store}.replaced.bak`);
		expect(markerOf(replaced ?? "")).toBe("after");
		expect(schemaOf(replaced ?? "")).toBe(CURRENT_SCHEMA);
	});

	it("restores, as the command", async () => {
		await storeAt(store, CURRENT_SCHEMA - 1);
		await pier(["daemon"], "listening on");
		// This pier reads the current schema, so the newest copy it can open is the one made.
		const { code, output } = await pier(["restore"]);
		expect(output).toContain(`(schema ${CURRENT_SCHEMA - 1})`);
		expect(code).toBe(0);
		expect(schemaOf(store)).toBe(CURRENT_SCHEMA - 1);
	});

	it("refuses while a daemon is running", async () => {
		await storeAt(store, CURRENT_SCHEMA - 1);
		let restored: Ran | undefined;
		await pier(["daemon"], "listening on", async () => {
			restored = await pier(["restore"]);
		});
		expect(restored?.output).toContain("a pier daemon is running");
		expect(restored?.code).toBe(1);
		expect(schemaOf(store)).toBe(CURRENT_SCHEMA);
		expect(backupsOf(store)).toHaveLength(1);
	});

	it("says there's nothing to restore", async () => {
		await storeAt(store, CURRENT_SCHEMA);
		const { code, output } = await pier(["restore"]);
		expect(code).toBe(1);
		expect(output).toContain("no copy of the store to restore");
	});
});
