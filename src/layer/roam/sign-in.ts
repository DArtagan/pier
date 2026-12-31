// Finding this host's Pi Roam and signing in to it as its owner, as the `pi-roam` command
// does: over the private socket in the Pi's data directory, which only this user can open.
// The command itself isn't used, since it starts a Roam that isn't running, and a service
// manager's Roam is its to start. The socket's address, its messages and the sign-in route
// aren't part of Roam's `/v1` API (its `src/local-socket.ts` and `plugins/sign-in/`, 1.12.0),
// so they're all here.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Roam answered and refused, so trying again won't help; anything else thrown here may pass. */
export class RoamRefused extends Error {}

/** The Pi's data directory: `$PIER_ROAM_DIR` (what `pi-roam --dir` was given), else that of the Pi named "default". */
export function roamDir(env: NodeJS.ProcessEnv = process.env): string {
	if (env.PIER_ROAM_DIR) return env.PIER_ROAM_DIR;
	return join(env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "pi", "pis", "default");
}

/** Where a running Roam listens, and its version. */
export interface RoamAddress {
	/** `127.0.0.1:<port>`. */
	readonly host: string;
	readonly version: string;
}

/** Where the Roam on `dir` listens; rejects while none runs there, or while it's still starting. */
export async function roamAddress(dir: string): Promise<RoamAddress> {
	const answer = await ask(dir, { kind: "status" });
	if (answer.kind === "starting") throw new Error(`Pi Roam on ${dir} is still starting`);
	if (answer.kind !== "running" || typeof answer.port !== "number") throw unexpected(dir, answer);
	// It listens on loopback, or on every interface: this machine's loopback either way.
	return { host: `127.0.0.1:${answer.port}`, version: String(answer.version) };
}

/**
 * A token for the Roam on `dir`, its owner's: the one kept in `file`, unless `renew` says it was
 * refused, else a new one, which is kept. It's good until signed out in Roam.
 */
export async function ownerToken(dir: string, file: string, options: { renew?: boolean } = {}): Promise<string> {
	const kept = await keptTokens(file);
	const known = kept[dir];
	if (known !== undefined && options.renew !== true) return known;
	const answer = await ask(dir, { kind: "command", name: "owner-link" });
	if (answer.kind !== "answer" || typeof answer.value !== "string") throw unexpected(dir, answer);
	// The link holds a one-time token after its `#`, which its own address takes for a lasting one.
	const link = new URL(answer.value);
	const response = await fetch(`${link.origin}${link.pathname}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ token: link.hash.slice(1) }),
	});
	if (!response.ok) throw new RoamRefused(`Pi Roam refused its own sign-in link (HTTP ${response.status})`);
	const { token } = (await response.json()) as { token?: unknown };
	if (typeof token !== "string") throw new RoamRefused("Pi Roam's sign-in gave no token");
	await keep(file, { ...kept, [dir]: token });
	return token;
}

/** The tokens in `file`, by data directory; none if it isn't there, or isn't what `keep` writes. */
async function keptTokens(file: string): Promise<Record<string, string>> {
	try {
		const kept: unknown = JSON.parse(await readFile(file, "utf8"));
		if (typeof kept !== "object" || kept === null) return {};
		return Object.fromEntries(Object.entries(kept).filter(([, token]) => typeof token === "string"));
	} catch (error) {
		if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw error;
	}
}

/** Written beside it and renamed, private from the start: a reader never finds half of it. */
async function keep(file: string, tokens: Record<string, string>): Promise<void> {
	await mkdir(dirname(file), { recursive: true, mode: 0o700 });
	const partial = `${file}.${randomBytes(6).toString("hex")}`;
	try {
		await writeFile(partial, `${JSON.stringify(tokens)}\n`, { mode: 0o600, flag: "wx" });
		await rename(partial, file);
	} catch (error) {
		await rm(partial, { force: true });
		throw error;
	}
}

type Answer = { readonly kind: string } & Readonly<Record<string, unknown>>;

/** What an answer that isn't the one asked for says; without the answer's values, which may hold a link. */
const unexpected = (dir: string, answer: Answer) =>
	new RoamRefused(
		answer.kind === "failed" ? `Pi Roam on ${dir}: ${answer.error}` : `Pi Roam on ${dir} answered "${answer.kind}"`,
	);

/** How long the server gets to answer on its socket, as `pi-roam` gives it. */
const ANSWER_MS = 5000;

/** One request to the server on `dir`, a line of JSON each way. */
function ask(dir: string, request: object): Promise<Answer> {
	const path = join(dir, "server.sock");
	return new Promise((resolve, reject) => {
		const socket = connect(path);
		const timer = setTimeout(() => socket.destroy(new Error(`Pi Roam on ${dir} doesn't answer`)), ANSWER_MS);
		let text = "";
		socket.setEncoding("utf8");
		socket.once("connect", () => socket.write(`${JSON.stringify(request)}\n`));
		socket.on("data", (chunk: string) => {
			text += chunk;
			const end = text.indexOf("\n");
			if (end < 0) return;
			try {
				resolve(JSON.parse(text.slice(0, end)) as Answer);
			} catch (error) {
				reject(new RoamRefused(`Pi Roam on ${dir} answered something that isn't JSON`, { cause: error }));
			}
			socket.destroy();
		});
		socket.once("error", (error: NodeJS.ErrnoException) => {
			const nobody = error.code === "ENOENT" || error.code === "ECONNREFUSED";
			reject(nobody ? new Error(`No Pi Roam runs on ${dir}`, { cause: error }) : error);
		});
		// After an answer or an error this settles nothing.
		socket.once("close", () => {
			clearTimeout(timer);
			reject(new Error(`Pi Roam on ${dir} went away before it answered`));
		});
	});
}
