// Credentials: the contract's third group, how a tool may act as someone elsewhere. Each
// is named, its value kept where it already lives (a file: sops-nix's, or any other),
// and granted everywhere or to some directories. pier holds no value in its config or
// its storage (todos/credentials.md, principles 1, 2 and 7). Two kinds so far:
//
//   token    read from its file at each call, and given as variables (GH_TOKEN); for git
//            hosts, git gets it over HTTPS through a credential helper, and SSH remotes
//            on those hosts are rewritten to HTTPS.
//   ssh key  loaded into an ssh-agent of the daemon's own, restricted to its destinations
//            (`ssh-add -h`, checked against known host keys): the key never reaches a
//            tool, which gets the agent's socket (p3's "signing" kind).
//
// A tool still runs as the user, so this keeps credentials from tools by default; it
// isn't a boundary (principle 11). Their values are replaced in tool output, as it
// streams and in the result, with `[redacted: <name>]`.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";

export interface TokenCredential {
	readonly kind: "token";
	/** The file holding the value; read at each call, so a rotated token needs no restart. */
	readonly file: string;
	/** The variables a granted call gets it in; the first is the one git's helper reads. */
	readonly variables: readonly [string, ...string[]];
	/** Hosts git reaches over HTTPS with it (`github.com`). */
	readonly git: readonly string[];
}

export interface SshCredential {
	readonly kind: "ssh";
	/** The private key, without a passphrase, readable only by the user. */
	readonly key: string;
	/** Where it may be used, `[user@]host` as `ssh-add -h` takes them. */
	readonly destinations: readonly string[];
	/**
	 * Known-hosts files to check the destinations' host keys against: the user's and the
	 * system's when empty. A destination with no known host key is left out, and logged.
	 */
	readonly knownHosts: readonly string[];
}

export type Credential = (TokenCredential | SshCredential) & {
	/** Every directory, or these and everything under them. */
	readonly grant: "everywhere" | readonly string[];
};

export interface CredentialsOptions {
	readonly credentials: Readonly<Record<string, Credential>>;
	/** A private directory for the agents' sockets. */
	readonly runtimeDir: string;
	readonly log?: (message: string) => void;
}

/** What a call in some directory gets. */
export interface Delivery {
	/** Laid over the call's variables. */
	readonly variables: Record<string, string>;
	/** The names granted, for the call's record. */
	readonly names: readonly string[];
	/** Values to redact from the call's output, by name. */
	readonly secrets: readonly { readonly name: string; readonly value: string }[];
}

/** The daemon's credentials: their agents, their grants, and what each call gets. */
export class Credentials {
	readonly #options: CredentialsOptions;
	readonly #agents = new Map<string, { socket: string; process: ChildProcess }>();
	/** Credentials that couldn't be made ready, by name, and why. */
	readonly unavailable = new Map<string, string>();
	/** Each SSH credential's destinations that its agent allows: those with a known host key. */
	readonly #destinations = new Map<string, readonly string[]>();

	constructor(options: CredentialsOptions) {
		this.#options = options;
	}

	get names(): readonly string[] {
		return Object.keys(this.#options.credentials);
	}

	/** Start an agent for each SSH key, restricted to its destinations. One that fails is logged, and not granted. */
	async start(): Promise<void> {
		const ssh = Object.entries(this.#options.credentials).filter(
			(entry): entry is [string, SshCredential & Credential] => entry[1].kind === "ssh",
		);
		if (ssh.length === 0) return;
		await mkdir(this.#options.runtimeDir, { recursive: true, mode: 0o700 });
		await Promise.all(
			ssh.map(async ([name, credential]) => {
				try {
					const files =
						credential.knownHosts.length > 0
							? credential.knownHosts
							: [join(homedir(), ".ssh", "known_hosts"), "/etc/ssh/ssh_known_hosts"];
					const known = credential.destinations.filter((destination) => hasHostKey(destination, files));
					const unknown = credential.destinations.filter((destination) => !known.includes(destination));
					if (unknown.length > 0) {
						this.#options.log?.(
							`credential ${name}: no known host key for ${unknown.join(", ")}, so its key won't work there`,
						);
					}
					if (known.length === 0) throw new Error("none of its destinations has a known host key");
					this.#agents.set(name, await startAgent(name, credential.key, known, files, this.#options.runtimeDir));
					this.#destinations.set(name, known);
				} catch (error) {
					const why = error instanceof Error ? error.message : String(error);
					this.unavailable.set(name, why);
					this.#options.log?.(`credential ${name} is unavailable: ${why}`);
				}
			}),
		);
	}

	async close(): Promise<void> {
		for (const agent of this.#agents.values()) agent.process.kill();
		await Promise.all([...this.#agents.values()].map((agent) => rm(agent.socket, { force: true })));
		this.#agents.clear();
	}

	/** The credentials granted in `cwd` that are ready, by name. */
	granted(cwd: string): [string, Credential][] {
		return Object.entries(this.#options.credentials).filter(
			([name, credential]) => !this.unavailable.has(name) && grants(credential.grant, cwd),
		);
	}

	/**
	 * What a call in `cwd` gets, over `variables` (for `GIT_CONFIG_COUNT`, which a project
	 * may have set already). A token whose file can't be read is logged, and left out.
	 */
	async deliver(cwd: string, variables: Readonly<Record<string, string>>): Promise<Delivery> {
		const delivered: Record<string, string> = {};
		const names: string[] = [];
		const secrets: { name: string; value: string }[] = [];
		const git = new GitConfig(variables);
		for (const [name, credential] of this.granted(cwd)) {
			if (credential.kind === "ssh") {
				const agent = this.#agents.get(name);
				if (agent === undefined) continue;
				delivered.SSH_AUTH_SOCK = agent.socket;
				names.push(name);
				continue;
			}
			let value: string;
			try {
				// biome-ignore lint/performance/noAwaitInLoops: a handful of credentials, each its own file
				value = (await readFile(credential.file, "utf8")).trim();
			} catch (error) {
				this.#options.log?.(`credential ${name}: can't read ${credential.file}: ${(error as Error).message}`);
				continue;
			}
			if (value === "") continue;
			for (const variable of credential.variables) delivered[variable] = value;
			for (const host of credential.git) {
				// The helper reads the variable when git asks, so the value isn't in git's config.
				const helper = `!f() { test "$1" = get && printf 'username=x-access-token\\npassword=%s\\n' "$${credential.variables[0]}"; }; f`;
				// An empty helper first: none from the user's config is asked before it.
				git.add(`credential.https://${host}.helper`, "");
				git.add(`credential.https://${host}.helper`, helper);
				git.add(`url.https://${host}/.insteadOf`, `git@${host}:`);
				git.add(`url.https://${host}/.insteadOf`, `ssh://git@${host}/`);
			}
			names.push(name);
			secrets.push({ name, value });
		}
		if (git.count > 0) {
			Object.assign(delivered, git.variables());
			// No prompt waits on a terminal that isn't there.
			delivered.GIT_TERMINAL_PROMPT = "0";
		}
		return { variables: delivered, names, secrets };
	}

	/** For the prompt: what's granted in `cwd`, by name, never by value. */
	describe(cwd: string): string | undefined {
		const lines = this.granted(cwd).flatMap(([name, credential]) => {
			if (credential.kind === "ssh") {
				const destinations = this.#destinations.get(name);
				if (destinations === undefined) return [];
				return [`- ${name}: an SSH agent (SSH_AUTH_SOCK) whose key works only for ${destinations.join(", ")}.`];
			}
			const parts = credential.variables.length === 0 ? [] : [credential.variables.join(", ")];
			if (credential.git.length > 0) {
				parts.push(`git over HTTPS for ${credential.git.join(", ")} (SSH remotes there are rewritten to HTTPS)`);
			}
			return [`- ${name}: ${parts.join("; ")}.`];
		});
		if (lines.length === 0) return undefined;
		return [
			"Commands here are granted these credentials, by pier's configuration:",
			...lines,
			"Use them through the tools that read them; never print their values. A value that reaches a tool's output is replaced with [redacted: <name>].",
		].join("\n");
	}

	/** The values granted in `cwd`, by name, to redact from any tool's result there. */
	async secrets(cwd: string): Promise<{ name: string; value: string }[]> {
		const secrets: { name: string; value: string }[] = [];
		for (const [name, credential] of this.granted(cwd)) {
			if (credential.kind !== "token") continue;
			try {
				// biome-ignore lint/performance/noAwaitInLoops: a handful of credentials, each its own file
				const value = (await readFile(credential.file, "utf8")).trim();
				if (value !== "") secrets.push({ name, value });
			} catch {
				// Unreadable: nothing was given, so nothing to redact.
			}
		}
		return secrets;
	}
}

/** Whether `grant` covers `cwd`: everywhere, or a granted directory or one under it. */
export function grants(grant: "everywhere" | readonly string[], cwd: string): boolean {
	if (grant === "everywhere") return true;
	const dir = resolve(cwd);
	return grant.some((granted) => {
		const root = resolve(granted);
		return dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep);
	});
}

/** `text` with each secret's value replaced by `[redacted: <name>]`. */
export function redact(text: string, secrets: readonly { readonly name: string; readonly value: string }[]): string {
	let redacted = text;
	// Longest first, so a value that contains another is replaced whole.
	for (const { name, value } of [...secrets].sort((a, b) => b.value.length - a.value.length)) {
		if (value.length >= 4) redacted = redacted.replaceAll(value, `[redacted: ${name}]`);
	}
	return redacted;
}

/** Entries for git's `GIT_CONFIG_COUNT`, after any the call's variables have already. */
class GitConfig {
	readonly #start: number;
	readonly #entries: [string, string][] = [];

	constructor(variables: Readonly<Partial<Record<string, string>>>) {
		const count = Number(variables.GIT_CONFIG_COUNT ?? "0");
		this.#start = Number.isInteger(count) && count > 0 ? count : 0;
	}

	get count(): number {
		return this.#entries.length;
	}

	add(key: string, value: string): void {
		this.#entries.push([key, value]);
	}

	variables(): Record<string, string> {
		const variables: Record<string, string> = { GIT_CONFIG_COUNT: String(this.#start + this.#entries.length) };
		this.#entries.forEach(([key, value], index) => {
			variables[`GIT_CONFIG_KEY_${this.#start + index}`] = key;
			variables[`GIT_CONFIG_VALUE_${this.#start + index}`] = value;
		});
		return variables;
	}
}

/**
 * Whether `destination`'s host has a key in one of `files`. `[user@]host`, or
 * `[user@][host]:port` for another port, which known_hosts keys by that form too.
 */
function hasHostKey(destination: string, files: readonly string[]): boolean {
	const host = destination.slice(destination.lastIndexOf("@") + 1);
	return files.some(
		(file) =>
			existsSync(file) &&
			spawnSync("ssh-keygen", ["-F", host, "-f", file], { encoding: "utf8" })
				.stdout.split("\n")
				.some((line) => line !== "" && !line.startsWith("#")),
	);
}

/** An ssh-agent holding `key` alone, usable only for `destinations`. */
async function startAgent(
	name: string,
	key: string,
	destinations: readonly string[],
	knownHosts: readonly string[],
	runtimeDir: string,
): Promise<{ socket: string; process: ChildProcess }> {
	const socket = join(runtimeDir, `ssh-agent-${name}.sock`);
	await rm(socket, { force: true });
	// -D: in the foreground, a child of the daemon, so it ends with it.
	const agent = spawn("ssh-agent", ["-D", "-a", socket], { stdio: "ignore" });
	try {
		await new Promise<void>((resolveStarted, reject) => {
			const started = Date.now();
			agent.once("error", reject);
			agent.once("exit", (code) => reject(new Error(`ssh-agent exited (${code})`)));
			const poll = () => {
				if (existsSync(socket)) resolveStarted();
				else if (Date.now() - started > 5_000) reject(new Error("ssh-agent didn't start"));
				else setTimeout(poll, 20);
			};
			poll();
		});
		agent.removeAllListeners("exit");
		const args = [
			"-q",
			...knownHosts.filter((file) => existsSync(file)).flatMap((file) => ["-H", file]),
			...destinations.flatMap((destination) => ["-h", destination]),
			key,
		];
		const added = await new Promise<{ code: number | null; stderr: string }>((done) => {
			const child = spawn("ssh-add", args, {
				env: { ...process.env, SSH_AUTH_SOCK: socket },
				stdio: ["ignore", "ignore", "pipe"],
			});
			let stderr = "";
			child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
			child.once("error", (error) => done({ code: null, stderr: error.message }));
			child.once("close", (code) => done({ code, stderr }));
		});
		if (added.code !== 0) throw new Error(`ssh-add refused the key: ${added.stderr.trim() || `exit ${added.code}`}`);
		return { socket, process: agent };
	} catch (error) {
		agent.kill();
		await rm(socket, { force: true });
		throw error;
	}
}
