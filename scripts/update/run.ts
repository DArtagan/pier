// The mechanical steps of a pi update (docs/updating.md), in order: clone and diff
// upstream, pull out the changelogs, check pier's workarounds and the files it loads by
// path, list the other dependencies and Node's releases, compare the wire format with
// main's, and check the live store on a copy: the new pier on it, then the old pier on
// what the new one wrote, and the way back. Reading, changing code and the gate stay
// the doc's.
//   node scripts/update/run.ts <old> <new> [--only <step>,...] [--main <path>]
// Run from the update's worktree, in the devenv shell, once <new> is installed
// (docs/updating.md, "Before you start"): the workarounds step runs a test against it.
// Steps: upstream, changelogs, workarounds, deps, wire, store. --main is the checkout to
// compare with and to run the old pier from (default ~/repositories/pier).
// Writes everything to captures/update-<new>/ here, and the clones to
// <main>/captures/upstream/, and prints a summary for the pull request at the end,
// also kept as summary.md; a run of some steps replaces only their lines in it.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index === -1 ? undefined : args.splice(index, 2)[1];
};
const only = option("--only")?.split(",");
const main = resolve(option("--main") ?? join(homedir(), "repositories", "pier"));
const [from, to] = args;
if (from === undefined || to === undefined || !/^\d+\.\d+\.\d+$/u.test(from) || !/^\d+\.\d+\.\d+$/u.test(to)) {
	console.error("usage: node scripts/update/run.ts <old> <new> [--only <step>,...] [--main <path>]");
	process.exit(2);
}

const here = process.cwd();
const run = join(here, "captures", `update-${to}`);
const upstream = join(main, "captures", "upstream");
const oldTree = join(upstream, `pi-${from}`);
const newTree = join(upstream, `pi-${to}`);
mkdirSync(run, { recursive: true });
mkdirSync(upstream, { recursive: true });

/**
 * What the pull request should say, by step; printed at the end. Kept by step in
 * `summary.json`, so a run of some steps (`--only`) replaces their lines and keeps the rest.
 */
const STEPS = ["upstream", "changelogs", "workarounds", "deps", "wire", "store"] as const;
type Step = (typeof STEPS)[number];
const summaryFile = join(run, "summary.json");
const summary: Partial<Record<Step, string[]>> = existsSync(summaryFile)
	? (JSON.parse(readFileSync(summaryFile, "utf8")) as Partial<Record<Step, string[]>>)
	: {};
let step: Step = "upstream";
const say = (line: string) => {
	summary[step]?.push(line);
};
/** Start `name`'s lines afresh. */
const begin = (name: Step) => {
	step = name;
	summary[name] = [];
	console.log(`== ${name}`);
};
const sh = (command: string, argv: string[], cwd = here, env: NodeJS.ProcessEnv = process.env): string =>
	execFileSync(command, argv, { cwd, env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
/** Like `sh`, but a non-zero exit (diff's, grep's) answers its output rather than throwing. */
const shAny = (command: string, argv: string[], cwd = here): string => {
	try {
		return sh(command, argv, cwd);
	} catch (error) {
		return String((error as { stdout?: string }).stdout ?? "");
	}
};
const wants = (name: string) => only === undefined || only.includes(name);

/** The packages pier depends on, as their directories in pi's repository. */
const PACKAGES = ["durable", "chord", "ai", "coding-agent", "tui", "schema", "env"];

function cloneOrPull(dir: string, url: string, branch?: string): void {
	if (existsSync(dir)) {
		// Fetched and reset, not pulled: a reading may have left the clone detached at an older
		// commit (p4 "read at" one), and a shallow clone's history may no longer join upstream's,
		// which `pull` refuses. Nothing is worked on in these clones.
		if (branch === undefined) {
			sh("git", ["-C", dir, "fetch", "-q", "origin", "HEAD"]);
			sh("git", ["-C", dir, "checkout", "-q", "-B", "main", "FETCH_HEAD"]);
		}
		return;
	}
	sh("git", ["clone", "-q", ...(branch === undefined ? [] : ["--depth", "1", "--branch", branch]), url, dir]);
}

function upstreamStep(): void {
	begin("upstream");
	cloneOrPull(oldTree, "https://github.com/earendil-works/pi", `v${from}`);
	cloneOrPull(newTree, "https://github.com/earendil-works/pi", `v${to}`);
	cloneOrPull(join(upstream, "pi-main"), "https://github.com/earendil-works/pi");
	cloneOrPull(join(upstream, "pcc"), "https://github.com/earendil-works/pi-claude-code");
	const touched = shAny("diff", [
		"-rq",
		join(oldTree, "packages"),
		join(newTree, "packages"),
		"-x",
		"CHANGELOG.md",
		"-x",
		"test",
		"-x",
		"*.test.ts",
	])
		.split("\n")
		.filter((line) => /packages\/(durable|coding-agent|tui|ai|chord|schema)\/src/u.test(line));
	writeFileSync(join(run, "touched.txt"), `${touched.join("\n")}\n`);
	const byPackage = new Map<string, number>();
	for (const line of touched) {
		const name = /packages\/([a-z-]+)\/src/u.exec(line)?.[1] ?? "?";
		byPackage.set(name, (byPackage.get(name) ?? 0) + 1);
	}
	say(
		`- Upstream: ${touched.length} files changed in the packages pier imports (${[...byPackage].map(([name, count]) => `${name} ${count}`).join(", ")}); touched.txt.`,
	);
	const pin = /pi-claude-code\/tar\.gz\/([0-9a-f]+)/u.exec(readFileSync(join(here, "package.json"), "utf8"))?.[1];
	if (pin !== undefined) {
		const commits = shAny("git", ["-C", join(upstream, "pcc"), "log", "--oneline", `${pin}..`]).trim();
		say(
			`- pi-claude-code: ${commits === "" ? `no commits since the pin (${pin.slice(0, 7)})` : `${commits.split("\n").length} commits since the pin; read them`}.`,
		);
	}
}

/**
 * What pier imports from each of pi's packages: its entry (`.`) and subpaths, from `src/`,
 * by the package's directory name in pi's repository. A breaking entry in a package or
 * subpath pier doesn't import may still matter (a dependency's), so this is beside the
 * count, not a filter of it.
 */
function importsByPackage(): Map<string, Set<string>> {
	const found = shAny("grep", ["-rhoE", '@earendil-works/[a-z-]+(/[a-z0-9/_-]+)?"', "src"]);
	const byPackage = new Map<string, Set<string>>();
	for (const match of found.matchAll(/@earendil-works\/([a-z-]+)(\/[a-z0-9/_-]+)?"/gu)) {
		const npm = match[1] ?? "";
		// pi-durable -> durable; chord -> chord; pi-coding-agent -> coding-agent.
		const dir = npm.replace(/^pi-/u, "");
		const subpaths = byPackage.get(dir) ?? new Set<string>();
		subpaths.add(match[2] === undefined ? "." : match[2].slice(1));
		byPackage.set(dir, subpaths);
	}
	return byPackage;
}

/**
 * Entries that raise a stored version, whatever their heading: "is version 4", "version
 * 3 to 4", "schema version". 1.9.0 raised `pi.live` to 4 under "Changed", which made the
 * update one-way; "Breaking Changes" is the authors' label for API changes needing a
 * migration, and says nothing of stored data.
 */
const VERSION_RAISE =
	/\bis (now )?version \d+|\bversion \d+ (to|->) \d+|\bschema version\b|\bmigrat(es|ed|ion)\b.*\bstore/iu;

function changelogsStep(): void {
	begin("changelogs");
	const parts: string[] = [];
	let breaking = 0;
	const counts: string[] = [];
	const raises: string[] = [];
	const imports = importsByPackage();
	for (const name of PACKAGES) {
		const file = join(newTree, "packages", name, "CHANGELOG.md");
		if (!existsSync(file)) continue;
		const lines = readFileSync(file, "utf8").split("\n");
		const start = lines.findIndex((line) => line.startsWith(`## [${to}]`));
		const end = lines.findIndex((line) => line.startsWith(`## [${from}]`));
		const section = start === -1 ? [] : lines.slice(start, end === -1 ? undefined : end);
		const own = section.filter((line) => !line.startsWith("## ["));
		const sectionBreaking = own
			.join("\n")
			.split(/^### /mu)
			.find((part) => part.startsWith("Breaking"));
		const count = sectionBreaking?.split("\n").filter((line) => line.startsWith("- ")).length ?? 0;
		breaking += count;
		parts.push(`=== ${name}\n${section.join("\n")}`);
		const used = imports.get(name);
		const importsText =
			used === undefined ? "pier imports nothing of it" : `pier imports ${[...used].sort().join(", ")}`;
		if (count > 0) counts.push(`${name} ${count} (${importsText})`);
		for (const line of own) {
			if (line.startsWith("- ") && VERSION_RAISE.test(line)) raises.push(`${name}: ${line.slice(2, 140)}…`);
		}
		console.log(
			`  ${name}: ${own.filter((line) => line.startsWith("- ")).length} entries, ${count} breaking; ${importsText}`,
		);
	}
	writeFileSync(join(run, "changelogs.md"), `${parts.join("\n\n")}\n`);
	say(
		`- Changelogs: ${breaking} entries under "Breaking Changes" (the authors' label for API changes needing a migration)${counts.length === 0 ? "" : `: ${counts.join("; ")}`}; changelogs.md. Read them all.`,
	);
	say(
		raises.length === 0
			? "- Stored versions: no entry says it raises one."
			: `- Stored versions: ${raises.length} entries may raise one, whatever their heading; the store step checks the old pier on it: ${raises.join(" | ")}`,
	);
}

/**
 * The names pier's comments say it copies or rebuilds from pi, in the two forms they
 * use: "pi's `name`" ("as pi's `name` does", "pi's `name` isn't exported"), and
 * "(`name`; not exported)" or "`name` isn't exported" on its own.
 */
function copiedNames(): string[] {
	const comments = shAny("grep", ["-rh", "not exported\\|isn't exported\\|pi's `", "src"]);
	const names = new Set<string>();
	const forms = [
		/pi's `([A-Za-z_$][A-Za-z0-9_$]*)(?:\.[A-Za-z0-9_$]+)?`/gu,
		/`([A-Za-z_$][A-Za-z0-9_$]*)`(?:; not exported|\)? isn't exported)/gu,
	];
	for (const form of forms) {
		for (const match of comments.matchAll(form)) if (match[1] !== undefined) names.add(match[1]);
	}
	return [...names].sort();
}

/**
 * A line that defines `name`: a function, class, constant, interface or type at the
 * start of a line (exported or not), or a method. An import's `type Name,` doesn't match.
 */
function definitionPattern(name: string): string {
	const declared = `^(export )?(default )?(declare )?(abstract )?(async )?(function\\*?|class|const|let|interface|type) ${name}\\b`;
	const method = `^\\s+(private |protected |public |static |async |readonly )*${name}(<[^>]*>)?\\(`;
	return `(${declared}|${method})`;
}

/** Where `name` is defined in pi's packages, at `tree`. */
function definitionsOf(tree: string, name: string): string[] {
	const pattern = definitionPattern(name);
	return shAny("grep", ["-rlE", pattern, ...PACKAGES.map((p) => join(tree, "packages", p, "src"))])
		.split("\n")
		.filter((file) => file !== "" && !/\.test\.ts$|\/test\//u.test(file));
}

/**
 * The text of `name`'s definition in `source`: from the line that defines it to the
 * line, at its indentation, that closes it (or to the next blank line, for a one-line
 * constant). Good enough to tell whether a definition changed, which a file's diff
 * can't when the file is pi's 5,000-line interactive mode.
 */
function definitionText(source: string, name: string): string | undefined {
	const lines = source.split("\n");
	const defines = new RegExp(definitionPattern(name), "u");
	const start = lines.findIndex((line) => defines.test(line));
	if (start === -1) return undefined;
	const indent = /^\s*/u.exec(lines[start] ?? "")?.[0] ?? "";
	const end = lines.findIndex(
		(line, index) => index > start && (line === `${indent}}` || line.startsWith(`${indent}};`) || line === ""),
	);
	return lines.slice(start, end === -1 ? undefined : end + 1).join("\n");
}

function workaroundsStep(): void {
	begin("workarounds");
	const lines: string[] = [];
	let changed = 0;
	for (const name of copiedNames()) {
		const files = definitionsOf(newTree, name);
		if (files.length === 0) {
			// A setting (pi's `tuiMode`) is a property, not a definition; anything else is gone.
			const mentioned = shAny("grep", ["-rlw", name, join(newTree, "packages", "coding-agent", "src")]).trim();
			if (mentioned !== "") {
				lines.push(`no def   ${name}: a property or setting, not a definition; still named in ${to}`);
				continue;
			}
			lines.push(`GONE     ${name}: not in ${to} at all; renamed or removed upstream? Find it by hand`);
			changed += 1;
			continue;
		}
		for (const file of files) {
			const old = file.replace(newTree, oldTree);
			const now = definitionText(readFileSync(file, "utf8"), name);
			const before = existsSync(old) ? definitionText(readFileSync(old, "utf8"), name) : undefined;
			const same = before !== undefined && before === now;
			if (!same) changed += 1;
			const state = before === undefined ? "NEW      " : same ? "same     " : "CHANGED  ";
			lines.push(`${state}${name}  ${file.slice(newTree.length + 1)}`);
		}
	}
	const listeners = shAny("grep", ["-n", "addInputListener", join("src", "host", "tui.ts")]).trim();
	writeFileSync(join(run, "workarounds.txt"), `${lines.join("\n")}\n\naddInputListener:\n${listeners}\n`);
	for (const line of lines) console.log(`  ${line}`);
	say(
		`- Workarounds: ${lines.length} files behind ${copiedNames().length} names pier copies; ${changed} changed since ${from}; workarounds.txt. Diff each CHANGED one, and the keys pier catches first (addInputListener).`,
	);
	// The files pier loads by path: their test loads each and checks its names.
	try {
		sh("npx", ["vitest", "run", "test/pi-dist.test.ts"]);
		say("- Files loaded by path (test/pi-dist.test.ts): all there, with the names pier uses.");
	} catch (error) {
		writeFileSync(join(run, "pi-dist.txt"), String((error as { stdout?: string }).stdout ?? error));
		say("- Files loaded by path (test/pi-dist.test.ts): FAILED; pi-dist.txt. Fix before anything else.");
	}
}

/** A GitHub `owner/repo` from a package's repository URL, if it's on GitHub. */
function githubRepo(url: string): string | undefined {
	return /github\.com[/:]([^/]+\/[^/.#]+)/u.exec(url)?.[1];
}

/** JSON from `url`, or undefined when it can't be had (offline, rate-limited). */
async function fetchJson(url: string): Promise<unknown> {
	try {
		const response = await fetch(url, { headers: { "user-agent": "pier-update" } });
		return response.ok ? await response.json() : undefined;
	} catch {
		return undefined;
	}
}

/**
 * The other dependencies: what `npm outdated` lists, each with its newest GitHub release's
 * title and first lines (security fixes are usually said there); and Node's newest
 * release on the devenv shell's major, with Node's own `security` flag, against the shell's.
 */
async function depsStep(): Promise<void> {
	begin("deps");
	const report: string[] = [];
	const outdated = JSON.parse(shAny("npm", ["outdated", "--json"]) || "{}") as Record<
		string,
		{ current?: string; latest?: string }
	>;
	const names = Object.keys(outdated).filter((name) => !name.startsWith("@earendil-works/"));
	const entries = await Promise.all(
		names.map(async (name) => {
			const { current, latest } = outdated[name] ?? {};
			const repo = githubRepo(shAny("npm", ["view", name, "repository.url"]).trim());
			const releases =
				repo === undefined ? undefined : await fetchJson(`https://api.github.com/repos/${repo}/releases?per_page=3`);
			const newest = Array.isArray(releases) ? (releases[0] as { tag_name?: string; body?: string }) : undefined;
			const notes =
				newest?.body
					?.split("\n")
					.filter((note) => note.trim() !== "")
					.slice(0, 6)
					.join("\n    ") ?? "(no GitHub release)";
			return `${name} ${current} -> ${latest}${repo === undefined ? "" : ` (${repo}, ${newest?.tag_name ?? "?"})`}\n    ${notes}`;
		}),
	);
	report.push(...entries);
	const security = names.filter((_, at) => /security|vulnerab|CVE-|GHSA-|DoS/iu.test(entries[at] ?? ""));
	say(
		names.length === 0
			? "- Other dependencies: none outdated."
			: `- Other dependencies: ${names.length} outdated (${names.map((name) => `${name} ${outdated[name]?.latest}`).join(", ")})${security.length === 0 ? "" : `; release notes mention security for ${security.join(", ")}`}; deps.txt.`,
	);

	// Node: the shell's, and the newest of its major, with Node's own security flag.
	const shell = process.version;
	const major = shell.split(".")[0];
	const index = await fetchJson("https://nodejs.org/dist/index.json");
	const line = Array.isArray(index)
		? (index as { version: string; date: string; security: boolean }[]).filter((release) =>
				release.version.startsWith(`${major}.`),
			)
		: [];
	const newer = line.filter((release) => compareVersions(release.version, shell) > 0);
	const newerSecurity = newer.filter((release) => release.security);
	report.push(
		`\nNode: the shell's ${shell}; ${major} line, newest first:\n${line
			.slice(0, 5)
			.map((release) => `    ${release.version} ${release.date}${release.security ? " security" : ""}`)
			.join("\n")}`,
	);
	say(
		line.length === 0
			? `- Node: the shell's ${shell}; Node's release index couldn't be read.`
			: newer.length === 0
				? `- Node: the shell's ${shell} is the newest ${major}.`
				: `- Node: the shell's ${shell}; ${newer[0]?.version} is out (${newer[0]?.date})${newerSecurity.length === 0 ? "" : `, and ${newerSecurity.map((release) => release.version).join(", ")} ${newerSecurity.length === 1 ? "is a security release" : "are security releases"}`}; deps.txt.`,
	);
	writeFileSync(join(run, "deps.txt"), `${report.join("\n")}\n`);
}

/** -1, 0 or 1, as `a` is older than, the same as, or newer than `b` (`v26.15.0`). */
function compareVersions(a: string, b: string): number {
	const parts = (version: string) => version.replace(/^v/u, "").split(".").map(Number);
	const [x, y] = [parts(a), parts(b)];
	for (let index = 0; index < 3; index++) {
		const difference = (x[index] ?? 0) - (y[index] ?? 0);
		if (difference !== 0) return Math.sign(difference);
	}
	return 0;
}

function wireStep(): void {
	begin("wire");
	// A tree from before 2026-12-07 has the sample at its old path.
	const sample = (cwd: string) =>
		sh("node", [existsSync(join(cwd, "bench/wire.ts")) ? "bench/wire.ts" : "experiments/wire/sample.ts"], cwd);
	const strip = (output: string) =>
		output
			.replace(/[0-9]{10,}/gu, "")
			.replace(/:[a-z0-9]{8,}"/gu, '"')
			.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gu, "<uuid>")
			.replace(/"durationMs":[0-9]+/gu, '"durationMs":0');
	const now = sample(here);
	const before = sample(main);
	writeFileSync(join(run, "wire-new.txt"), now);
	writeFileSync(join(run, "wire-main.txt"), before);
	const same = strip(now) === strip(before);
	say(
		`- Wire format: ${same ? "the same as main's" : "DIFFERENT from main's; diff wire-main.txt wire-new.txt, ignoring ids and times"}.`,
	);
}

/** The live store's SQLite schema version. */
function schemaOf(file: string): number {
	const db = new DatabaseSync(file, { readOnly: true });
	try {
		return Number((db.prepare("select version from durable_schema").get() as { version: number }).version);
	} finally {
		db.close();
	}
}

/**
 * The newest version stored of each kind of document, from Durable's tables, as
 * `src/host/store-backup.ts` reads them (not imported: the script runs on any tree).
 */
function documentVersions(file: string): Map<string, number> {
	const db = new DatabaseSync(file, { readOnly: true });
	try {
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

const sameVersions = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) =>
	a.size === b.size && [...a].every(([kind, version]) => b.get(kind) === version);

const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();

function vacuumInto(source: string, target: string): void {
	rmSync(target, { force: true });
	const db = new DatabaseSync(source, { readOnly: true });
	try {
		db.prepare("VACUUM INTO ?").run(target);
	} finally {
		db.close();
	}
}

/**
 * Start a daemon from `tree` on the store in `state`, list every conversation, stop it.
 * `error` is what the list said last when it failed: a daemon that starts can still fail
 * to read the store, as pier on Durable 1.8.0 does on a `pi.live` of version 4.
 */
async function listWith(
	tree: string,
	state: string,
	socketDir: string,
): Promise<{ count: number; log: string; error?: string }> {
	rmSync(socketDir, { recursive: true, force: true });
	mkdirSync(socketDir, { mode: 0o700 });
	const socket = join(socketDir, "pier.sock");
	// Off real Claude: the daemon resumes every run the copy caught mid-way.
	const env = { ...process.env, PI_CLAUDE_CODE_COMMAND: "false", PIER_SOCKET: socket, PIER_STATE_DIR: state };
	const daemon = spawn("node", ["src/host/cli.ts", "daemon"], { cwd: tree, env, stdio: ["ignore", "pipe", "pipe"] });
	let log = "";
	daemon.stdout.on("data", (chunk: Buffer) => {
		log += chunk;
	});
	daemon.stderr.on("data", (chunk: Buffer) => {
		log += chunk;
	});
	const exited = new Promise<void>((done) => daemon.once("exit", () => done()));
	let error: string | undefined;
	/** The conversations the daemon lists, once it answers; -1 if it never did, or exited. */
	const listed = async (attempt: number): Promise<number> => {
		if (attempt >= 40) return -1;
		await sleep(250);
		if (daemon.exitCode !== null) return -1;
		try {
			// A line per family of forks: the state's mark (or a space), then `#<number>`,
			// and `+<n> forks` for the rest of the family. Older piers began at `#`. On the
			// copy's socket: without `env`, the list asks the live daemon about the live store.
			return sh("node", ["src/host/cli.ts", "list", "--all"], tree, env)
				.split("\n")
				.filter((line) => /^(?:. )?#\d+/u.test(line))
				.reduce((sum, line) => sum + 1 + Number(/ {2}\+(\d+) forks?(?: {2}|$)/u.exec(line)?.[1] ?? 0), 0);
		} catch (failed) {
			const said = failed as { stdout?: string; stderr?: string };
			const text = `${said.stdout ?? ""}${said.stderr ?? ""}`.trim();
			// Not listening yet, or it can't read the store: a refusal ends the tries.
			if (/newer version|newer than supported|upgraded by a newer pier/u.test(text)) {
				error = text;
				return -1;
			}
			return listed(attempt + 1);
		}
	};
	const count = await listed(0);
	daemon.kill("SIGTERM");
	await exited;
	return { count, log, ...(error === undefined ? {} : { error }) };
}

/**
 * Put the store in `state` back as it was before the upgrade, with the pier at `tree`:
 * its `pier restore`, or, for a pier from before that command (0.7.0 and older), by
 * hand, as the README says: the newest copy over the store, without its log.
 */
function restoreWith(tree: string, state: string, socketDir: string): { how: string; output: string } {
	const env = {
		...process.env,
		PI_CLAUDE_CODE_COMMAND: "false",
		PIER_SOCKET: join(socketDir, "pier.sock"),
		PIER_STATE_DIR: state,
	};
	const source = readFileSync(join(tree, "src", "host", "cli.ts"), "utf8");
	if (source.includes('case "restore"')) {
		try {
			const output = execFileSync("node", ["src/host/cli.ts", "restore"], { cwd: tree, env, encoding: "utf8" });
			return { how: "by the old pier's `pier restore`", output };
		} catch (error) {
			const failed = error as { stdout?: string; stderr?: string };
			return { how: "by `pier restore`, which FAILED", output: `${failed.stdout ?? ""}${failed.stderr ?? ""}` };
		}
	}
	const copy = join(state, "pier.sqlite");
	const backups = readdirSync(state)
		.filter((name) => /^pier\.sqlite\.schema-\d+\.bak$/u.test(name))
		.sort((a, b) => Number(/\d+/u.exec(b)?.[0]) - Number(/\d+/u.exec(a)?.[0]));
	const migrated = schemaOf(copy);
	const newest = backups.find((name) => Number(/schema-(\d+)/u.exec(name)?.[1]) < migrated);
	if (newest === undefined) return { how: "not at all: no copy to restore", output: "" };
	for (const name of ["pier.sqlite", "pier.sqlite-wal", "pier.sqlite-shm"]) rmSync(join(state, name), { force: true });
	writeFileSync(copy, readFileSync(join(state, newest)));
	return { how: "by hand (the old pier has no `pier restore`)", output: `copied ${newest} over pier.sqlite\n` };
}

async function storeStep(): Promise<void> {
	begin("store");
	const live = join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "pier", "pier.sqlite");
	if (!existsSync(live)) {
		say(`- Live store: none at ${live}; skipped.`);
		return;
	}
	const dir = join(run, "store");
	const state = join(dir, "state");
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(state, { recursive: true });
	const copy = join(state, "pier.sqlite");
	vacuumInto(live, copy);
	const schemaBefore = schemaOf(copy);
	const documentsBefore = documentVersions(copy);

	const opened = await listWith(here, state, join(dir, "run"));
	writeFileSync(join(run, "store-new.log"), opened.log);
	const reports = opened.log.split("\n").filter((line) => /report /u.test(line));
	const schemaAfter = schemaOf(copy);
	const documentsAfter = documentVersions(copy);
	// Kinds whose newest stored version the new pier raised: as one-way as the schema.
	const raised = [...documentsAfter].flatMap(([kind, after]) => {
		const before = documentsBefore.get(kind);
		return before !== undefined && after > before ? [`${kind} ${before} -> ${after}`] : [];
	});
	say(
		`- Live store, on a copy: the new pier listed ${opened.count} conversations, with ${reports.length} reports in its log (store-new.log); durable_schema ${schemaBefore} -> ${schemaAfter}; documents raised: ${raised.length === 0 ? "none" : raised.join(", ")}.`,
	);

	// Whatever the versions say, the old pier tries the store the new one wrote: that's the
	// question "one-way" asks, and 1.9.0 raised a document's version under "Changed". If it
	// can't, the new daemon should have copied the store first (src/host/store-backup.ts),
	// and the old pier's `pier restore` should bring the copy back, for the old pier to open.
	const tried = await listWith(main, state, join(dir, "run"));
	writeFileSync(join(run, "store-old-on-new.log"), `${tried.log}${tried.error ?? ""}\n`);
	const refusal =
		tried.error ??
		tried.log.split("\n").find((line) => /newer version|newer than supported|upgraded by a newer pier/u.test(line));
	if (refusal === undefined && tried.count === opened.count) {
		say(
			`- One-way: no; the old pier (${main}) listed all ${tried.count} on the store the new one wrote (store-old-on-new.log).`,
		);
	} else {
		const backup = `${copy}.schema-${schemaBefore}.bak`;
		const copied = existsSync(backup) && sameVersions(documentVersions(backup), documentsBefore);
		const restoring = restoreWith(main, state, join(dir, "run"));
		writeFileSync(join(run, "store-restore.log"), restoring.output);
		const restored = await listWith(main, state, join(dir, "run"));
		writeFileSync(join(run, "store-old-restored.log"), restored.log);
		const why = [
			...(schemaAfter === schemaBefore ? [] : [`durable_schema ${schemaBefore} -> ${schemaAfter}`]),
			...raised,
		];
		say(
			[
				`- ONE-WAY UPDATE: ${why.length === 0 ? "the old pier can't read what the new one wrote, with no version raised (read store-old-on-new.log)" : `it raises ${why.join(", ")}`}.`,
				`The new daemon's copy from before: ${copied ? "made" : "MISSING"}.`,
				`The old pier on the store the new one wrote: ${refusal === undefined ? `listed ${tried.count} of ${opened.count} (read store-old-on-new.log)` : `refused ("${oneLine(refusal.replace(/^.*?: /u, ""))}")`}.`,
				`Restored ${restoring.how} (store-restore.log): the old pier listed ${restored.count}.`,
				'Say so first in the pull request (docs/updating.md, "Report").',
			].join(" "),
		);
	}
	// The copy and its backup hold every conversation: they go once checked.
	rmSync(dir, { recursive: true, force: true });
}

if (wants("upstream")) upstreamStep();
if (wants("changelogs")) changelogsStep();
if (wants("workarounds")) workaroundsStep();
if (wants("deps")) await depsStep();
if (wants("wire")) wireStep();
if (wants("store")) await storeStep();

writeFileSync(summaryFile, `${JSON.stringify(summary, null, "\t")}\n`);
const summaryLines = STEPS.flatMap((name) => summary[name] ?? []);
const summaryText = `## Update ${from} -> ${to}: the mechanical checks\n\n${summaryLines.join("\n")}\n`;
writeFileSync(join(run, "summary.md"), summaryText);
console.log(`\n${summaryText}\nWritten to ${run}`);
