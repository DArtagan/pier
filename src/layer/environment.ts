// The environment contract: what a conversation's tool calls run with. Every variable a
// command gets is one of the contract's, and nothing else, not the daemon's process and
// not the pane that attached: an allowlist, never a denylist. Later sources win:
//
//   base       the user's login shell, read once, filtered to BASE_VARIABLES
//   project    direnv's export in the working directory (its `.env` included, as is)
//   settings   pier's configuration (`tools.variables`)
//   identity   PIER=1, and PIER_CONVERSATION
//
// Delivered through bash's `prepare` hook: each call's `env` is the contract's variables,
// with `inheritEnv: false`. Not through NodeExecutionEnv's `shellEnv`, which
// `inheritEnv: false` drops too (Durable 1.6.0, `env/node.ts`, `getShellEnv`). `read`,
// `write` and `edit` take no environment. Variables aren't a boundary: a tool still runs
// as the user, and can reach what the user can by path.
import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative } from "node:path";
import { inflateSync } from "node:zlib";
import type { Context } from "@earendil-works/chord/context";
import {
	AgentDoc,
	type ConversationId,
	type DocumentReader,
	defineExtension,
	type Extension,
	hook,
	section,
	ToolTask,
} from "@earendil-works/pi-durable";
import { createBashTool, createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools";
import { type Credentials, redact } from "./credentials.ts";

/**
 * The login shell's variables a tool gets; one the shell doesn't set is left out. Not
 * XDG_RUNTIME_DIR: D-Bus clients find the session bus at
 * `$XDG_RUNTIME_DIR/bus` by default, and through it the keyring's Secret Service, so a
 * tool that had it could reach them by accident. It's a convention, not a lock: some
 * clients look in `/run/user/<uid>/bus` without it (SecretSpec's keyring provider does),
 * and any tool can by path.
 */
export const BASE_VARIABLES: readonly (string | RegExp)[] = [
	"HOME",
	"USER",
	"LOGNAME",
	"SHELL",
	"PATH",
	"LANG",
	/^LC_[A-Z]+$/u,
	"TZ",
	"TZDIR",
	"TMPDIR",
	"LOCALE_ARCHIVE",
	"NIX_PATH",
	"NIX_PROFILES",
	"NIX_USER_PROFILE_DIR",
	"TERMINFO_DIRS",
	"XDG_DATA_DIRS",
	"XDG_CONFIG_DIRS",
];

/**
 * The login shell's environment, modelled on p4's `pi.shell-env` plugin
 * (`apps/p4/plugins/shell-env/login-shell-env.ts`), which p4 ships but
 * doesn't publish: when pier runs on p4, that plugin is what replaces this. Like it, the
 * shell starts from the few variables a terminal starts one with, runs as an interactive
 * login shell (else a login shell), and writes what it ends with to a file in a private
 * folder, so nothing a profile prints, asks or greets with is mistaken for it. Unlike it,
 * pier takes the account's shell before `$SHELL` (the daemon's `$SHELL` is whatever its
 * service manager had), and reads the whole environment, for tools, not single variables.
 */

/** What a terminal starts a login shell with, from the daemon's environment, as p4's `LOGIN_SHELL_VARIABLES`. */
const LOGIN_SHELL_VARIABLES = [
	"HOME",
	"USER",
	"LOGNAME",
	"SHELL",
	"PATH",
	"TERM",
	"LANG",
	"TMPDIR",
	// Where zsh's and fish's own startup files are: without them, a user's may be missed.
	"ZDOTDIR",
	"XDG_CONFIG_HOME",
] as const;

/**
 * What the login shell starts with: `LOGIN_SHELL_VARIABLES` of `env`, those set, with HOME,
 * USER, LOGNAME and SHELL the account's whatever `env` says. A variable of the daemon's own
 * environment would otherwise reach the startup files, and stay when they stop setting it.
 */
export function loginShellStart(
	shell: string,
	env: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
	const user = userInfo();
	const picked: Record<string, string> = {};
	for (const name of LOGIN_SHELL_VARIABLES) {
		const value = env[name];
		if (value !== undefined && value !== "") picked[name] = value;
	}
	return { ...picked, HOME: user.homedir, USER: user.username, LOGNAME: user.username, SHELL: shell };
}

/** The user's login shell, by absolute path: an empty environment has no PATH to find one with. */
export function loginShell(): string {
	const user = userInfo();
	// getent reads NSS (LDAP and the like too); where there's none (macOS), the passwd entry Node reads.
	const getent = spawnSync("getent", ["passwd", user.username], { encoding: "utf8" });
	const shell = getent.status === 0 ? getent.stdout.trim().split(":")[6] : undefined;
	return shell || user.shell || "/bin/sh";
}

/**
 * The whole environment of the user's login shell, as a new terminal gets it: the system's
 * and the user's profiles, and the interactive startup files (`.bashrc`, `.zshrc`,
 * `config.fish`), where many add to PATH; without a desktop's or a pane's variables. Tried
 * as an interactive login shell, then, if that fails or takes too long, as a login shell.
 * Throws if both fail.
 */
export async function probeLoginEnvironment(
	shell = loginShell(),
	timeoutMs = 15_000,
	start: Readonly<Record<string, string>> = loginShellStart(shell),
): Promise<Record<string, string>> {
	const folder = await mkdtemp(join(tmpdir(), "pier-login-env-"));
	try {
		await chmod(folder, 0o700);
		const failures: string[] = [];
		for (const [how, flags] of [
			["interactive login", ["-l", "-i", "-c"]],
			["login", ["-l", "-c"]],
		] as const) {
			const out = join(folder, how.replace(" ", "-"));
			// `env -0` to a file of its own: a profile may print a greeting, or set PROMPT_COMMAND,
			// so the shell's output isn't read. One syntax sh, bash, zsh and fish all take.
			// biome-ignore lint/performance/noAwaitInLoops: the second only if the first fails
			const ran = await run(shell, [...flags, `env -0 > '${out}'`], {
				cwd: userInfo().homedir,
				env: { ...start },
				timeoutMs,
			});
			const text = ran.status === 0 ? await readFile(out, "utf8").catch(() => undefined) : undefined;
			if (text?.includes("=")) return parseEnv0(text);
			failures.push(
				`as ${how}: ${ran.spawnError ?? `exit ${ran.status ?? "(killed)"}`} ${lastLines(ran.stderr)}`.trim(),
			);
		}
		throw new Error(`The login shell ${shell} didn't give its environment: ${failures.join("; ")}`);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

function parseEnv0(text: string): Record<string, string> {
	const variables: Record<string, string> = {};
	for (const line of text.split("\0")) {
		const equals = line.indexOf("=");
		if (equals > 0) variables[line.slice(0, equals)] = line.slice(equals + 1);
	}
	return variables;
}

/** `login`'s variables that are on the list, and TERM=dumb: there's no terminal. */
export function baseVariables(
	login: Readonly<Record<string, string>>,
	list: readonly (string | RegExp)[] = BASE_VARIABLES,
): Record<string, string> {
	const kept = Object.entries(login).filter(([name]) =>
		list.some((entry) => (typeof entry === "string" ? entry === name : entry.test(name))),
	);
	return { ...Object.fromEntries(kept), TERM: "dumb" };
}

/** Where a directory's project environment stands. */
export type ProjectStatus =
	/** Evaluated; `variables` holds it. */
	| "ready"
	/** No `.envrc` here or above, or no direnv: nothing to add. */
	| "none"
	/** Being evaluated, for the first time or after a change. */
	| "pending"
	/** An `.envrc` that hasn't been allowed (`direnv allow`), or was denied (`direnv deny`). */
	| "blocked"
	/** direnv failed; `error` says how. */
	| "failed";

export interface ProjectEnvironment {
	readonly status: ProjectStatus;
	/** What the project sets, over the login environment: a name with `null` is unset. */
	readonly variables: Readonly<Record<string, string | null>>;
	readonly error?: string;
}

interface Watch {
	readonly path: string;
	readonly modtime: number;
	readonly exists: boolean;
}

interface Entry {
	current?: ProjectEnvironment & { watches: readonly Watch[] };
	evaluating?: Promise<void>;
}

/**
 * The first executable `name` on any of `paths` (PATH-style lists), in order: so the login
 * shell's PATH first, then the daemon's own. Undefined if none has it.
 */
export function findExecutable(name: string, paths: readonly (string | undefined)[]): string | undefined {
	for (const list of paths) {
		for (const dir of (list ?? "").split(delimiter)) {
			if (dir === "") continue;
			const candidate = join(dir, name);
			try {
				accessSync(candidate, constants.X_OK);
				if (statSync(candidate).isFile()) return candidate;
			} catch {
				// Not here.
			}
		}
	}
	return undefined;
}

export interface ProjectEnvironmentsOptions {
	/** The whole login environment: direnv reports a difference against what it's given. */
	login: Readonly<Record<string, string>>;
	/**
	 * direnv, by path; `null` for none. Default the first on the login shell's PATH, else on
	 * the daemon's own, else none.
	 */
	direnv?: string | null;
	log?: (message: string) => void;
	/** How long one evaluation may take. Default ten minutes: a changed devenv.nix may build. */
	timeoutMs?: number;
}

/**
 * Each directory's project environment, from `direnv export json` run there with the
 * whole login environment, as a shell entering the directory would get it. Evaluated in
 * the background and cached; evaluated again when a file direnv watches changes
 * (`DIRENV_WATCHES`: the `.envrc`, devenv's files, direnv's allow list). Only an allowed
 * `.envrc` runs: direnv's own trust gate. Without direnv, no project has an environment.
 *
 * direnv allows a file by its path, so a new git worktree's `.envrc` is blocked though it
 * holds what was allowed in the repository's main checkout. pier allows it then, itself,
 * when another worktree of the same repository holds the same file, byte for byte, at the
 * same place, and direnv allows it there (`#allowWorktreeCopy`). An `.envrc` changed in
 * the worktree differs, and stays blocked until it's allowed by hand; one denied there
 * (`direnv deny`) is never allowed.
 */
export class ProjectEnvironments {
	readonly #entries = new Map<string, Entry>();
	readonly #options: ProjectEnvironmentsOptions;
	/** direnv, by path; undefined when there's none. */
	readonly direnv: string | undefined;

	constructor(options: ProjectEnvironmentsOptions) {
		this.#options = options;
		this.direnv =
			options.direnv === null
				? undefined
				: (options.direnv ?? findExecutable("direnv", [options.login.PATH, process.env.PATH]));
	}

	/**
	 * Where `dir`'s environment stands now, starting an evaluation if it needs one: the
	 * last evaluation's, while a new one runs after a change, or `pending` before the first.
	 */
	peek(dir: string): ProjectEnvironment {
		const current = this.#refresh(dir).current;
		return current === undefined ? { status: "pending", variables: {} } : strip(current);
	}

	/**
	 * `dir`'s environment, waiting up to `waitMs` for an evaluation under way. One that
	 * takes longer is left running, and this answers with what's known: the environment
	 * from before a change, or `pending`, with no variables.
	 */
	async get(dir: string, waitMs: number): Promise<ProjectEnvironment> {
		const entry = this.#refresh(dir);
		if (entry.evaluating !== undefined) {
			let timer: NodeJS.Timeout | undefined;
			const waited = new Promise<void>((resolve) => {
				timer = setTimeout(resolve, waitMs);
			});
			await Promise.race([entry.evaluating, waited]);
			clearTimeout(timer);
		}
		return this.peek(dir);
	}

	#refresh(dir: string): Entry {
		let entry = this.#entries.get(dir);
		if (entry === undefined) {
			entry = {};
			this.#entries.set(dir, entry);
		}
		if (entry.evaluating === undefined && !fresh(entry.current)) {
			const evaluating = this.#evaluate(dir, entry).finally(() => {
				if (entry.evaluating === evaluating) delete entry.evaluating;
			});
			entry.evaluating = evaluating;
		}
		return entry;
	}

	/** The login environment without the variables of a direnv already loaded, so direnv starts afresh. */
	#env(): Record<string, string> {
		return Object.fromEntries(Object.entries(this.#options.login).filter(([name]) => !name.startsWith("DIRENV_")));
	}

	/** direnv's export in `dir`. */
	#export(direnv: string, dir: string): Promise<Ran> {
		return run(direnv, ["export", "json"], {
			cwd: dir,
			env: this.#env(),
			timeoutMs: this.#options.timeoutMs ?? 10 * 60_000,
		});
	}

	/** The `.envrc` direnv finds for `dir`, and whether it's allowed there: direnv's own status. */
	async #found(direnv: string, dir: string): Promise<{ path: string; allowed: Allowed } | undefined> {
		const status = await run(direnv, ["status", "--json"], { cwd: dir, env: this.#env(), timeoutMs: 10_000 });
		try {
			const found = (
				JSON.parse(status.stdout) as { state?: { foundRC?: { path?: unknown; allowed?: unknown } | null } }
			).state?.foundRC;
			if (typeof found?.path !== "string" || typeof found.allowed !== "number") return undefined;
			const allowed = (["allowed", "not allowed", "denied"] as const)[found.allowed];
			return allowed === undefined ? undefined : { path: found.path, allowed };
		} catch {
			return undefined;
		}
	}

	/**
	 * Allow the `.envrc` blocking `dir`, if it's in a linked git worktree and another worktree
	 * of the same repository holds the same file, byte for byte, at the same place, allowed
	 * there. Returns that file, or undefined when nothing was allowed. A file that changes
	 * between the comparison and the allow is denied again: it's the copy that was compared
	 * that's allowed, or none.
	 */
	async #allowWorktreeCopy(direnv: string, dir: string): Promise<string | undefined> {
		const found = await this.#found(direnv, dir);
		// Only one never allowed: one denied (`direnv deny`) was denied on purpose.
		if (found?.allowed !== "not allowed") return undefined;
		const git = findExecutable("git", [this.#options.login.PATH, process.env.PATH]);
		if (git === undefined) return undefined;
		const options = { cwd: dirname(found.path), env: this.#env(), timeoutMs: 10_000 };
		const top = (await run(git, ["rev-parse", "--show-toplevel"], options)).stdout.trim();
		if (top === "") return undefined;
		const place = relative(top, found.path);
		if (place.startsWith("..") || isAbsolute(place)) return undefined;
		const listed = (await run(git, ["worktree", "list", "--porcelain"], { ...options, cwd: top })).stdout;
		const here = await realpath(top).catch(() => top);
		const worktrees = listed.split("\n").flatMap((line) => (line.startsWith("worktree ") ? [line.slice(9)] : []));
		const contents = await readFile(found.path).catch(() => undefined);
		if (contents === undefined) return undefined;
		for (const worktree of worktrees) {
			// biome-ignore lint/performance/noAwaitInLoops: a handful of worktrees, the first match is enough
			if ((await realpath(worktree).catch(() => worktree)) === here) continue;
			const copy = join(worktree, place);
			const theirs = await readFile(copy).catch(() => undefined);
			if (theirs === undefined || !theirs.equals(contents)) continue;
			const status = await this.#found(direnv, dirname(copy));
			if (status?.path !== copy || status.allowed !== "allowed") continue;
			const allowed = await run(direnv, ["allow", found.path], options);
			if (allowed.status !== 0) return undefined;
			const after = await readFile(found.path).catch(() => undefined);
			if (after === undefined || !after.equals(contents)) {
				await run(direnv, ["deny", found.path], options);
				this.#options.log?.(`${found.path} changed as it was allowed, so it's denied: allow it by hand`);
				return undefined;
			}
			return copy;
		}
		return undefined;
	}

	async #evaluate(dir: string, entry: Entry): Promise<void> {
		const log = this.#options.log ?? (() => {});
		const started = performance.now();
		if (this.direnv === undefined) {
			entry.current = { status: "none", variables: {}, watches: [] };
			return;
		}
		let result = await this.#export(this.direnv, dir);
		if (/ is blocked\b/u.test(result.stderr)) {
			const copy = await this.#allowWorktreeCopy(this.direnv, dir);
			if (copy !== undefined) {
				log(`allowed the .envrc for ${dir}: the same file is allowed at ${copy}, in the same repository`);
				result = await this.#export(this.direnv, dir);
			}
		}
		const ms = Math.round(performance.now() - started);
		let exported: Record<string, string | null> = {};
		try {
			if (result.stdout.trim() !== "") exported = JSON.parse(result.stdout) as Record<string, string | null>;
		} catch {
			// Reported below, as a failure.
		}
		const watches = decodeWatches(exported.DIRENV_WATCHES);
		const variables = Object.fromEntries(Object.entries(exported).filter(([name]) => !name.startsWith("DIRENV_")));
		let next: ProjectEnvironment;
		if (result.spawnError !== undefined) {
			next = { status: "none", variables: {}, error: result.spawnError };
		} else if (/ is blocked\b/u.test(result.stderr)) {
			next = { status: "blocked", variables: {} };
		} else if (
			result.status === 0 &&
			exported.DIRENV_FILE !== undefined &&
			Object.keys(variables).length === 0 &&
			(await this.#found(this.direnv, dir))?.allowed === "denied"
		) {
			// direnv says nothing of a denied file: it exports none of it, and exits 0.
			next = { status: "blocked", variables: {} };
		} else if (result.status !== 0) {
			next = { status: "failed", variables: {}, error: lastLines(result.stderr) || `exit ${result.status}` };
		} else if (exported.DIRENV_FILE === undefined && Object.keys(variables).length === 0) {
			next = { status: "none", variables: {} };
		} else {
			next = { status: "ready", variables };
		}
		// Nothing to watch (no .envrc, no direnv): looked at again on the next call, which is cheap.
		entry.current = { ...next, watches };
		if (next.status !== "none") {
			const count = next.status === "ready" ? `, ${Object.keys(variables).length} variables` : "";
			const why = next.error === undefined ? "" : `: ${next.error}`;
			log(`project environment of ${dir}: ${next.status}${count}, ${ms} ms${why}`);
		}
	}
}

function strip(current: ProjectEnvironment & { watches: readonly Watch[] }): ProjectEnvironment {
	const { watches: _watches, ...environment } = current;
	return environment;
}

/** Whether nothing direnv watches has changed since `current` was evaluated. */
function fresh(current: { status: ProjectStatus; watches: readonly Watch[] } | undefined): boolean {
	if (current === undefined || current.watches.length === 0) return false;
	return current.watches.every((watch) => {
		try {
			const stat = statSync(watch.path);
			return watch.exists && Math.floor(stat.mtimeMs / 1000) === watch.modtime;
		} catch {
			return !watch.exists;
		}
	});
}

/** direnv's `DIRENV_WATCHES`: zlib-compressed JSON, in URL-safe base64. */
function decodeWatches(value: string | null | undefined): Watch[] {
	if (!value) return [];
	try {
		return JSON.parse(inflateSync(Buffer.from(value, "base64url")).toString("utf8")) as Watch[];
	} catch {
		return [];
	}
}

function lastLines(text: string): string {
	return text.trim().split("\n").slice(-3).join(" / ");
}

/** direnv's own word for an `.envrc` (its `status --json`, 0 to 2). */
type Allowed = "allowed" | "not allowed" | "denied";

interface Ran {
	status: number | null;
	stdout: string;
	stderr: string;
	spawnError?: string;
}

function run(
	command: string,
	args: readonly string[],
	options: { cwd: string; env: Record<string, string>; timeoutMs: number },
): Promise<Ran> {
	return new Promise((resolve) => {
		// `env.PATH` is where `command` is looked for. In a process group of its own, so that
		// at its deadline everything it started goes too (an interactive shell's jobs, a
		// direnv evaluation's nix): `timeout` alone would kill the first process only.
		const child = spawn(command, args, {
			cwd: options.cwd,
			env: options.env,
			stdio: ["ignore", "pipe", "pipe"],
			detached: true,
		});
		const deadline = setTimeout(() => {
			try {
				if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
			} catch {
				// Gone already.
			}
		}, options.timeoutMs);
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
		child.once("error", (error) => {
			clearTimeout(deadline);
			resolve({ status: null, stdout, stderr, spawnError: error.message });
		});
		child.once("close", (status) => {
			clearTimeout(deadline);
			resolve({ status, stdout, stderr });
		});
	});
}

/** `variables` with `changes` applied: a name with `null` is removed. */
function apply(variables: Record<string, string>, changes: Readonly<Record<string, string | null>>): void {
	for (const [name, value] of Object.entries(changes)) {
		if (value === null) delete variables[name];
		else variables[name] = value;
	}
}

export interface EnvironmentOptions {
	/** The login shell's whole environment (`probeLoginEnvironment`); the base is filtered from it. */
	login: Readonly<Record<string, string>>;
	/** Agent settings, laid over the base and the project's: pier's `tools.variables`. */
	settings?: Readonly<Record<string, string>>;
	/** The conversation's name for PIER_CONVERSATION, such as `thenixbeast#3`; none leaves it out. */
	name?: (conversationId: ConversationId, read: DocumentReader, context: Context) => Promise<string | undefined>;
	/** How long a call waits for a project's environment being evaluated. Default 60 s. */
	projectWaitMs?: number;
	/** A bash call's timeout in seconds when the model gives none. Default none. */
	timeoutSeconds?: number;
	log?: (message: string) => void;
	/**
	 * The cache of project environments to use: one passed by whoever else evaluates them
	 * from the same login environment, so a directory is evaluated once; or a test's own.
	 * Default a cache of its own.
	 */
	projects?: ProjectEnvironments;
	/** What a call may act as elsewhere: none when absent. */
	credentials?: Credentials;
}

/** The contract, assembled for each call. */
export class ToolEnvironment {
	readonly base: Readonly<Record<string, string>>;
	readonly projects: ProjectEnvironments;
	readonly #options: EnvironmentOptions;

	readonly credentials: Credentials | undefined;

	constructor(options: EnvironmentOptions) {
		this.#options = options;
		this.credentials = options.credentials;
		this.base = baseVariables(options.login);
		this.projects =
			options.projects ??
			new ProjectEnvironments({ login: options.login, ...(options.log === undefined ? {} : { log: options.log }) });
	}

	/** Every variable a call in `cwd` for `conversationId` gets. */
	async variables(
		cwd: string,
		conversationId: ConversationId,
		read: DocumentReader,
		context: Context,
	): Promise<Record<string, string>> {
		return (await this.#call(cwd, conversationId, read, context)).variables;
	}

	/** A call's variables, the credentials it was given, and their values to redact. */
	async #call(
		cwd: string,
		conversationId: ConversationId,
		read: DocumentReader,
		context: Context,
	): Promise<{ variables: Record<string, string>; names: readonly string[]; secrets: readonly Secret[] }> {
		const variables = { ...this.base };
		const project = await this.projects.get(cwd, this.#options.projectWaitMs ?? 60_000);
		apply(variables, project.variables);
		Object.assign(variables, this.#options.settings ?? {});
		// Credentials after the settings: a granted agent or token wins over one named there.
		const delivery = await this.credentials?.deliver(cwd, variables);
		Object.assign(variables, delivery?.variables ?? {});
		variables.PIER = "1";
		const name = await this.#options.name?.(conversationId, read, context);
		if (name === undefined) delete variables.PIER_CONVERSATION;
		else variables.PIER_CONVERSATION = name;
		return { variables, names: delivery?.names ?? [], secrets: delivery?.secrets ?? [] };
	}

	/**
	 * The coding tools, `read`, `write`, `edit` and `bash`, as Durable's `CodingTools` and
	 * under its name, with bash's calls run under the contract. Install it in place of
	 * `CodingTools`, and `section()` with the prompt's.
	 */
	tools(): Extension {
		// The secrets each running call was given, by call, for its output's redaction.
		const given = new Map<string, readonly Secret[]>();
		const bash = createBashTool({
			prepare: async (execution, api, context) => {
				const call = await this.#call(execution.cwd, api.conversationId, api, context);
				execution.env = call.variables;
				execution.inheritEnv = false;
				if (call.secrets.length > 0) given.set(api.callId, call.secrets);
				// The call's record (principle 8): which credentials it was given, by name, never value.
				if (call.names.length > 0) {
					api.diagnostic({
						severity: "info",
						code: "pier.credentials",
						message: `Credentials given: ${call.names.join(", ")}`,
					});
				}
			},
		});
		const timeout = this.#options.timeoutSeconds;
		const execute: typeof bash.execute = async (args, api, context) => {
			// Streamed output is shown, and stored as it runs, before the result's hooks see it
			// ("shown is not stored"), so the redaction happens as it streams. A chunk split
			// inside a value slips through here; the result is redacted whole afterwards.
			const output = (chunk: string | Uint8Array, skipped?: Parameters<typeof api.output>[1]) => {
				const secrets = given.get(api.callId);
				if (secrets === undefined) return api.output(chunk, skipped);
				const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
				return api.output(redact(text, secrets), skipped);
			};
			// Output past the model's limit is spilled whole to a file (`Full output: <path>`),
			// by Durable's environment, from the raw stream: it's redacted once the call ends.
			const spills: string[] = [];
			const diagnostic = (reported: Parameters<typeof api.diagnostic>[0]) => {
				const spilled =
					reported.code === "full_output" ? /^Full output: (.+)$/u.exec(reported.message)?.[1] : undefined;
				if (spilled !== undefined) spills.push(spilled);
				return api.diagnostic(reported);
			};
			// A proxy, so the api's own methods (its document reads among them) keep their receiver.
			const redacting = new Proxy(api, {
				get(target, key) {
					if (key === "output") return output;
					if (key === "diagnostic") return diagnostic;
					// Durable: a wrapper that transforms output turns the window off, so skipped text can't get around it.
					if (key === "outputWindow") return;
					const value: unknown = Reflect.get(target, key, target);
					return typeof value === "function" ? value.bind(target) : value;
				},
			});
			try {
				return await bash.execute(
					timeout === undefined ? args : { ...args, timeout: args.timeout ?? timeout },
					this.credentials === undefined ? api : redacting,
					context,
				);
			} finally {
				const secrets = given.get(api.callId);
				given.delete(api.callId);
				if (secrets !== undefined)
					await Promise.all(spills.map((path) => redactFile(path, secrets, this.#options.log)));
			}
		};
		return defineExtension({
			name: "coding-tools",
			tools: [createReadTool(), createWriteTool(), createEditTool(), { ...bash, execute }],
			hooks: this.credentials === undefined ? [] : [this.#redaction()],
		});
	}

	/**
	 * Every tool's result, in a directory where tokens are granted, with their values
	 * replaced: a `read` of a file that holds one too, and what slipped past the streaming.
	 */
	#redaction() {
		const credentials = this.credentials;
		return hook(ToolTask, {
			afterTool: async (_call, result, api, context) => {
				if (credentials === undefined) return;
				const cwd = (await api.snapshot(AgentDoc, api.conversationId, context))?.cwd;
				if (cwd === undefined) return;
				const secrets = await credentials.secrets(cwd);
				if (secrets.length === 0) return;
				// Every string the result carries: the model's text, programs' structured output, the UI's details.
				const redacted = redactStrings(result, secrets);
				return redacted === result ? undefined : redacted;
			},
		});
	}

	/** A prompt section saying when the project's environment isn't there: pending, not allowed, or failed. */
	section(): Extension {
		return defineExtension({
			name: "pier.environment",
			sections: [
				section("project_environment", (input) => this.#describe(input.agent.cwd)),
				section("credentials", (input) =>
					input.agent.cwd === undefined ? undefined : this.credentials?.describe(input.agent.cwd),
				),
			],
		});
	}

	/**
	 * What the model should know of its project's environment, when it isn't simply there.
	 * Waits a little for one being evaluated, so a warm project doesn't flash "pending".
	 */
	async #describe(cwd: string | undefined): Promise<string | undefined> {
		if (cwd === undefined) return undefined;
		const project = await this.projects.get(cwd, 3_000);
		switch (project.status) {
			case "ready":
			case "none":
				return undefined;
			case "pending":
				return "The project's environment (direnv) is still being prepared. Until it's ready, commands may run without the project's toolchain on PATH.";
			case "blocked":
				return "This project's .envrc hasn't been allowed (`direnv allow`), or was denied, so commands run without the project's environment. Don't allow it yourself: ask the user. (A worktree's .envrc is allowed by pier when it's the same file the repository already allows, so a blocked one here has been changed, or was never allowed.)";
			case "failed":
				return `The project's environment (direnv) failed to load, so commands run without it: ${project.error ?? "unknown error"}`;
		}
	}
}

interface Secret {
	readonly name: string;
	readonly value: string;
}

/** The file at `path`, `secrets` redacted from it, in place. One that can't be rewritten is removed, and logged. */
async function redactFile(path: string, secrets: readonly Secret[], log?: (message: string) => void): Promise<void> {
	try {
		const text = await readFile(path, "utf8");
		const redacted = redact(text, secrets);
		if (redacted !== text) await writeFile(path, redacted, { mode: 0o600 });
	} catch (error) {
		await rm(path, { force: true }).catch(() => {});
		log?.(`removed ${path}, which couldn't be redacted: ${(error as Error).message}`);
	}
}

/** `value` with `secrets` redacted from every string in it; the same object when there's nothing to redact. */
function redactStrings<T>(value: T, secrets: readonly Secret[]): T {
	if (typeof value === "string") return redact(value, secrets) as T;
	if (Array.isArray(value)) {
		const items = value.map((item: unknown) => redactStrings(item, secrets));
		return items.some((item, index) => item !== value[index]) ? (items as T) : value;
	}
	if (value === null || typeof value !== "object") return value;
	let changed = false;
	const entries = Object.entries(value).map(([key, item]) => {
		const redacted = redactStrings(item, secrets);
		if (redacted !== item) changed = true;
		return [key, redacted] as const;
	});
	return changed ? (Object.fromEntries(entries) as T) : value;
}
