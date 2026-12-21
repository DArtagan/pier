// A copy of the store before a new pier upgrades it, and the way back.
//
// A Durable release can upgrade the store two ways, and the release before then can't
// read it. It can raise its SQLite schema (`durable_schema`; 1.8.0 took it from 2 to 3),
// which the first open migrates. Or it can raise a document's version (1.9.0 took
// `pi.live` from 3 to 4), which each document migrates as it's written: an older Durable
// then throws on reading one ("has newer version 4 than 3"). pier is deployed by system
// updates on several hosts, its daemon restarted by systemd, with nobody there to take a
// backup by hand. So the daemon takes one itself, before it opens a store this pier will
// upgrade either way, and `pier restore` puts one back once the older pier is installed
// again. It's for upgrades only, not a backup of the data: it keeps the two newest
// copies, and makes none while the store stays as this pier writes it.
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AgentDoc, InboxDoc, LiveDoc, NestedCallDoc, ProviderDoc, UsageDoc } from "@earendil-works/pi-durable";
import { CURRENT_SQLITE_SCHEMA_VERSION } from "@earendil-works/pi-durable/storage/sqlite";
import { ConversationMarksDoc } from "../layer/conversation.ts";
import { ForkDoc, NumbersDoc } from "./daemon.ts";

/** How many copies are kept: the newest, and the one before, for an upgrade that skips a release. */
const KEEP = 2;

/** The schema version this pier's Durable writes. */
export const CURRENT_SCHEMA = CURRENT_SQLITE_SCHEMA_VERSION;

/**
 * The version this pier writes of each kind of document it stores: Durable's (every one
 * its entry exports; `test/store-backup.test.ts` checks none is missing) and pier's own.
 * Not `pier.client-env`, which piers before the environment contract wrote: this one
 * neither reads nor writes it, so its stored version never changes.
 */
export const CURRENT_DOCUMENTS: ReadonlyMap<string, number> = new Map(
	[AgentDoc, InboxDoc, LiveDoc, NestedCallDoc, ProviderDoc, UsageDoc, ConversationMarksDoc, ForkDoc, NumbersDoc].map(
		({ definition }) => [definition.kind, definition.version],
	),
);

/**
 * The newest version stored of each kind of document in the store at `path`: Durable's
 * `documents` and `document_revisions` tables, not exported, read as
 * `test/store-backup.test.ts` checks on a store Durable made. Empty for a store not made
 * yet. A document migrates as it's written, so an upgraded store holds both versions for
 * a while; the newest says which pier last wrote it.
 */
export function documentsOf(path: string): Map<string, number> {
	if (!existsSync(path)) return new Map();
	const db = new DatabaseSync(path, { readOnly: true });
	try {
		const table = db.prepare("select 1 from sqlite_master where type = 'table' and name = 'document_revisions'").get();
		if (table === undefined) return new Map();
		const rows = db
			.prepare(
				"select d.kind as kind, max(r.version) as version from document_revisions r join documents d on d.id = r.document_id group by d.kind",
			)
			.all() as { kind: string; version: number }[];
		return new Map(rows.map((row) => [row.kind, Number(row.version)]));
	} finally {
		db.close();
	}
}

/** A kind of document whose stored version differs from this pier's: `from` stored, `to` this pier's. */
export interface DocumentChange {
	kind: string;
	from: number;
	to: number;
}

/**
 * The kinds of document in the store at `path` stored at another version than `current`
 * says, older or newer. Kinds this pier doesn't know are left out: nothing here reads them.
 */
export function documentChanges(
	path: string,
	current: ReadonlyMap<string, number> = CURRENT_DOCUMENTS,
): DocumentChange[] {
	return [...documentsOf(path)].flatMap(([kind, from]) => {
		const to = current.get(kind);
		return to === undefined || to === from ? [] : [{ kind, from, to }];
	});
}

const describeChanges = (changes: readonly DocumentChange[]) =>
	changes.map(({ kind, from, to }) => `${kind} ${from} to ${to}`).join(", ");

/** Whether the pier these versions describe can read the store at `path`: nothing in it is newer. */
function readable(path: string, schema: number, documents: ReadonlyMap<string, number>): boolean {
	const stored = schemaOf(path);
	if (stored !== undefined && stored > schema) return false;
	return documentChanges(path, documents).every((change) => change.from <= change.to);
}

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

/** A copy made before an upgrade, and what the upgrade changes, to log. */
export interface Upgrade extends StoreBackup {
	/** The schema this pier upgrades the store to, when it's newer than the store's. */
	toSchema?: number;
	documents: DocumentChange[];
}

/**
 * Before the daemon opens the store at `path`: if this pier will upgrade it, its schema
 * or a kind of document being older than this pier's, copy it to `<path>.schema-<n>.bak`,
 * `<n>` its schema, and keep only the newest copies. Returns the copy made, if any. A copy
 * for documents alone has the schema of the store, so it takes the name of one made
 * before an earlier upgrade at that schema, which the older pier's `pier restore` finds
 * by it. A store newer than this pier is left alone: `newerStoreHint` says what to do.
 */
export function backupBeforeUpgrade(
	path: string,
	current: number = CURRENT_SCHEMA,
	documents: ReadonlyMap<string, number> = CURRENT_DOCUMENTS,
): Upgrade | undefined {
	const schema = schemaOf(path);
	if (schema === undefined || schema > current) return undefined;
	const changes = documentChanges(path, documents);
	if (changes.some((change) => change.from > change.to)) return undefined;
	if (schema === current && changes.length === 0) return undefined;
	const backup = { path: `${path}.schema-${schema}.bak`, schema };
	copyStore(path, backup.path);
	for (const old of backupsOf(path).slice(KEEP)) rmSync(old.path, { force: true });
	return { ...backup, ...(schema < current ? { toSchema: current } : {}), documents: changes };
}

/** The daemon's line for an upgrade it's about to make. */
export function upgradeLine(upgrade: Upgrade): string {
	const what = [
		...(upgrade.toSchema === undefined ? [] : [`from schema ${upgrade.schema} to ${upgrade.toSchema}`]),
		...(upgrade.documents.length === 0 ? [] : [`documents ${describeChanges(upgrade.documents)}`]),
	];
	return `upgrading the store ${what.join("; ")}; a copy from before: ${upgrade.path}`;
}

/** What to say when the store is newer than this pier, which Durable will refuse to read. */
export function newerStoreHint(
	path: string,
	current: number = CURRENT_SCHEMA,
	documents: ReadonlyMap<string, number> = CURRENT_DOCUMENTS,
): string | undefined {
	const schema = schemaOf(path);
	if (schema === undefined) return undefined;
	const newer = documentChanges(path, documents).filter((change) => change.from > change.to);
	if (schema <= current && newer.length === 0) return undefined;
	const what =
		schema > current
			? `schema ${schema}; this pier reads ${current}`
			: `documents ${newer.map(({ kind, from, to }) => `${kind} ${from}, where this pier reads ${to}`).join(", ")}`;
	const usable = backupsOf(path).find((backup) => readable(backup.path, current, documents));
	return (
		`the store (${path}) was upgraded by a newer pier (${what}). ` +
		(usable === undefined
			? "No copy from before that upgrade is left: run the newer pier again."
			: `Run \`pier restore\` to go back to the copy made before that upgrade (${basename(usable.path)}); what was written since is lost.`)
	);
}

/** What `restore` did. */
export interface Restored {
	from: StoreBackup;
	/** The store it replaced, kept once, or `undefined` if there was none. */
	replaced: string | undefined;
}

/**
 * Put back the newest copy this pier can open (its schema and documents no newer than
 * this pier's), in place of the store at `path`. The daemon must be stopped. The store it replaces is
 * kept, as one file, at `<path>.replaced.bak` (one, overwritten by the next restore), so
 * a restore can be undone. The store's write-ahead log and its index go with it: left
 * beside the restored file, SQLite would replay the newer log into it.
 */
export function restore(
	path: string,
	current: number = CURRENT_SCHEMA,
	documents: ReadonlyMap<string, number> = CURRENT_DOCUMENTS,
): Restored {
	const from = backupsOf(path).find((backup) => readable(backup.path, current, documents));
	if (from === undefined) {
		const found = backupsOf(path);
		throw new Error(
			found.length === 0
				? `no copy of the store to restore beside ${path}`
				: `no copy this pier can open (it reads schema ${current}; there are ${found.map((b) => basename(b.path)).join(", ")}, each newer)`,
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
