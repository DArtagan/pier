// The copy of the store a daemon takes before its Durable upgrades the schema, and
// `pier restore`, which puts it back after going back to an older pier
// (src/host/store-backup.ts). Stores at an older schema are made with this Durable's own
// migrations, stopped short, then given a conversation, so each is what an older pier
// left. The daemon and `pier restore` run as the real CLI, as systemd starts them, with a
// fake Claude Code that lists the default model and answers nothing else
// (`fake-claude.ts`), and an agent dir of their own: nothing here calls a model, or
// writes the user's model list.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import * as durable from "@earendil-works/pi-durable";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase, openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	backupBeforeUpgrade,
	backupsOf,
	CURRENT_DOCUMENTS,
	CURRENT_SCHEMA,
	documentChanges,
	documentsOf,
	newerStoreHint,
	restore,
	schemaOf,
} from "../src/host/store-backup.ts";
import { writeFakeClaude } from "./fake-claude.ts";

const cli = resolve(import.meta.dirname, "..", "src", "host", "cli.ts");
let dir: string;
let state: string;
let store: string;
let claude: string;

// A test may run several daemons, one after another: past vitest's 5 s on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "pier-store-backup-"));
	state = join(dir, "state");
	await mkdir(state, { mode: 0o700 });
	store = join(state, "pier.sqlite");
	claude = await writeFakeClaude(dir);
	// A model of pi-claude-code's own list. The default is one Claude Code has to name, and its
	// answer is sometimes lost on a busy machine (AGENTS.md, "Working with pi-claude-code"): the
	// daemon then stops before it opens the store.
	await writeFile(join(dir, "config.yaml"), "model: claude-code/claude-opus-5-5\n");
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
				PI_CLAUDE_CODE_COMMAND: claude,
				// The model list the daemon asks for at startup is kept here, not in ~/.pi/agent.
				PI_CODING_AGENT_DIR: join(dir, "agent"),
				// Not the user's configuration, but `dir`'s.
				PIER_CONFIG: join(dir, "config.yaml"),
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

/** A store as this pier leaves it: Durable's tables at its schema, and a conversation's documents. */
async function currentStore(path: string): Promise<void> {
	const harness = await Harness.open(
		await openNodeSqliteStorage(path),
		{ models: createModels(), registry: createRegistry() },
		BACKGROUND_CONTEXT,
	);
	await harness.createConversation(
		{ ownership: { kind: "ownerless" }, agent: { model: { provider: "faux", modelId: "faux-1" } } },
		BACKGROUND_CONTEXT,
	);
	await harness.close(BACKGROUND_CONTEXT);
}

/** Set every stored revision of `kind` to `version`, as a pier writing that version would have. */
function storeVersion(path: string, kind: string, version: number): void {
	const raw = new DatabaseSync(path);
	raw
		.prepare("update document_revisions set version = ? where document_id in (select id from documents where kind = ?)")
		.run(version, kind);
	raw.close();
}

const LIVE = durable.LiveDoc.definition;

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
		expect(backup).toMatchObject({
			path: `${store}.schema-${CURRENT_SCHEMA - 1}.bak`,
			schema: CURRENT_SCHEMA - 1,
			toSchema: CURRENT_SCHEMA,
		});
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

describe("documents", () => {
	it("are read from a store Durable made, by kind, at the versions this pier writes", async () => {
		await currentStore(store);
		const stored = documentsOf(store);
		expect(stored.get(LIVE.kind)).toBe(LIVE.version);
		for (const [kind, version] of stored) expect(CURRENT_DOCUMENTS.get(kind)).toBe(version);
		expect(documentChanges(store)).toEqual([]);
	});

	it("this pier knows are all of Durable's", () => {
		// Every document definition Durable's entry exports; a new one belongs in CURRENT_DOCUMENTS.
		const exported = Object.values(durable).flatMap((value) => {
			if (value === null || (typeof value !== "object" && typeof value !== "function")) return [];
			const { definition } = value as { definition?: { kind?: unknown; version?: unknown; scope?: unknown } };
			return typeof definition?.kind === "string" &&
				typeof definition.version === "number" &&
				definition.scope !== undefined
				? [[definition.kind, definition.version]]
				: [];
		});
		expect(exported.length).toBeGreaterThan(0);
		for (const [kind, version] of exported) expect(CURRENT_DOCUMENTS.get(kind as string)).toBe(version);
	});

	it("older than this pier's get a copy before the daemon upgrades them, at the same schema", async () => {
		await currentStore(store);
		storeVersion(store, LIVE.kind, LIVE.version - 1);
		const { output } = await pier(["daemon"], "listening on");
		expect(output).toContain(`upgrading the store documents ${LIVE.kind} ${LIVE.version - 1} to ${LIVE.version}`);
		const copy = `${store}.schema-${CURRENT_SCHEMA}.bak`;
		expect(documentsOf(copy).get(LIVE.kind)).toBe(LIVE.version - 1);
		expect(schemaOf(copy)).toBe(CURRENT_SCHEMA);
	});

	it("at this pier's versions get no copy", async () => {
		await currentStore(store);
		const { output } = await pier(["daemon"], "listening on");
		expect(output).not.toContain("upgrading the store");
		expect(backupsOf(store)).toEqual([]);
	});

	it("newer than this pier's stop the daemon with what to do, and the older pier restores the copy", async () => {
		// The copy a newer pier made, then the store it upgraded.
		await currentStore(store);
		const copy = `${store}.schema-${CURRENT_SCHEMA}.bak`;
		await currentStore(copy);
		storeVersion(store, LIVE.kind, LIVE.version + 1);
		const { code, output } = await pier(["daemon"]);
		expect(code).toBe(1);
		expect(output).toContain(`${LIVE.kind} ${LIVE.version + 1}, where this pier reads ${LIVE.version}`);
		expect(output).toContain("pier restore");
		expect(backupsOf(store).map((backup) => backup.path)).toEqual([copy]);

		const restored = await pier(["restore"]);
		expect(restored.code).toBe(0);
		expect(documentsOf(store).get(LIVE.kind)).toBe(LIVE.version);
		expect(documentsOf(`${store}.replaced.bak`).get(LIVE.kind)).toBe(LIVE.version + 1);
	});

	it("newer than this pier's in every copy leave nothing to restore", async () => {
		await currentStore(store);
		const copy = `${store}.schema-${CURRENT_SCHEMA}.bak`;
		await currentStore(copy);
		storeVersion(copy, LIVE.kind, LIVE.version + 1);
		storeVersion(store, LIVE.kind, LIVE.version + 1);
		expect(newerStoreHint(store)).toContain("No copy from before that upgrade is left");
		expect(() => restore(store)).toThrow(/no copy this pier can open/u);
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
