// A copy of the store before a new pier upgrades it, and the way back.
//
// A Durable release can raise its SQLite schema (`durable_schema`; 1.8.0 took it from 2
// to 3). The first open migrates the store, and the release before then refuses it. pier
// is deployed by system updates on several hosts, its daemon restarted by systemd, with
// nobody there to take a backup by hand. So the daemon takes one itself, before it opens a
// store whose schema is older than its Durable's, and `pier restore` puts one back once
// the older pier is installed again. It's for upgrades only, not a backup of the data:
// it keeps the two newest copies, and makes none while the schema stays the same.
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CURRENT_SQLITE_SCHEMA_VERSION } from "@earendil-works/pi-durable/storage/sqlite";

/** How many copies are kept: the newest, and the one before, for an upgrade that skips a release. */
const KEEP = 2;

/** The schema version this pier's Durable writes. */
export const CURRENT_SCHEMA = CURRENT_SQLITE_SCHEMA_VERSION;

/**
 * The store's schema version, or `undefined` for a store not made yet (no file, or no
 * schema table). Durable's default schema names its table `durable_schema`; it isn't
 * exported, and `test/store-backup.test.ts` reads it from a store Durable made.
 */
export function schemaOf(path: string): number | undefined {
	if (!existsSync(path)) return undefined;
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		const table = db.prepare("select 1 from sqlite_master where type = 'table' and name = 'durable_schema'").get();
		if (table === undefined) return undefined;
		const row = db.prepare("select version from durable_schema where singleton = 1").get() as
			| { version: number }
			| undefined;
		return row === undefined ? undefined : Number(row.version);
	} finally {
		db.close();
	}
}

/** A copy of the store, made before an upgrade: where it is, and the schema it holds. */
export interface StoreBackup {
	path: string;
	schema: number;
}

const BACKUP = /^(.+)\.schema-(\d+)\.bak$/u;

/** The copies of the store at `path`, newest schema first. */
export function backupsOf(path: string): StoreBackup[] {
	const dir = dirname(path);
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.flatMap((name) => {
			const match = BACKUP.exec(name);
			return match?.[1] === basename(path) ? [{ path: join(dir, name), schema: Number(match[2]) }] : [];
		})
		.sort((a, b) => b.schema - a.schema);
}

/**
 * Copy `source` to `target` as one consistent file, by SQLite's `VACUUM INTO`: it reads
 * the committed state, the write-ahead log's included. Written beside the target and
 * renamed, so a crash leaves no half copy under the target's name.
 */
function copyStore(source: string, target: string): void {
	const partial = `${target}.partial`;
	rmSync(partial, { force: true });
	const db = new DatabaseSync(source, { readOnly: true });
	try {
		db.prepare("VACUUM INTO ?").run(partial);
	} finally {
		db.close();
	}
	renameSync(partial, target);
}

/**
 * Before the daemon opens the store at `path`: if its schema is older than this pier's,
 * copy it to `<path>.schema-<n>.bak`, and keep only the newest copies. Returns the copy
 * made, if any. A store newer than this pier is left alone: Durable refuses it, and
 * `newerStoreHint` says what to do.
 */
export function backupBeforeUpgrade(path: string, current: number = CURRENT_SCHEMA): StoreBackup | undefined {
	const schema = schemaOf(path);
	if (schema === undefined || schema >= current) return undefined;
	const backup = { path: `${path}.schema-${schema}.bak`, schema };
	copyStore(path, backup.path);
	for (const old of backupsOf(path).slice(KEEP)) rmSync(old.path, { force: true });
	return backup;
}

/** What to say when the store is newer than this pier, which Durable will refuse to open. */
export function newerStoreHint(path: string, current: number = CURRENT_SCHEMA): string | undefined {
	const schema = schemaOf(path);
	if (schema === undefined || schema <= current) return undefined;
	const usable = backupsOf(path).find((backup) => backup.schema <= current);
	return (
		`the store (${path}) was upgraded by a newer pier (schema ${schema}; this pier reads ${current}). ` +
		(usable === undefined
			? "No copy from before that upgrade is left: run the newer pier again."
			: `Run \`pier restore\` to go back to the copy made before that upgrade (schema ${usable.schema}); what was written since is lost.`)
	);
}

/** What `restore` did. */
export interface Restored {
	from: StoreBackup;
	/** The store it replaced, kept once, or `undefined` if there was none. */
	replaced: string | undefined;
}

/**
 * Put back the newest copy this pier can open (its schema no newer than `current`), in
 * place of the store at `path`. The daemon must be stopped. The store it replaces is
 * kept, as one file, at `<path>.replaced.bak` (one, overwritten by the next restore), so
 * a restore can be undone. The store's write-ahead log and its index go with it: left
 * beside the restored file, SQLite would replay the newer log into it.
 */
export function restore(path: string, current: number = CURRENT_SCHEMA): Restored {
	const from = backupsOf(path).find((backup) => backup.schema <= current);
	if (from === undefined) {
		const found = backupsOf(path);
		throw new Error(
			found.length === 0
				? `no copy of the store to restore beside ${path}`
				: `no copy this pier can open (it reads schema ${current}; there are ${found.map((b) => b.schema).join(", ")})`,
		);
	}
	let replaced: string | undefined;
	if (existsSync(path)) {
		replaced = `${path}.replaced.bak`;
		copyStore(path, replaced);
	}
	for (const file of [path, `${path}-wal`, `${path}-shm`]) rmSync(file, { force: true });
	copyStore(from.path, path);
	return { from, replaced };
}
