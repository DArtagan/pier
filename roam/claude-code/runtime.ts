// What pi-claude-code's source finds in place of what a Roam plugin doesn't have, or has to
// do otherwise (scripts/roam/bundle.ts puts these names there, and this file in each bundle).
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The text of pi-claude-code's inert-mcp.mjs, which the bundler writes in. */
declare const INERT_MCP: string;

const FOLDER = "pier-claude-code-";
let folder: string | undefined;

/**
 * `tmpdir` to pi-claude-code: a private folder of this process's, made when first needed.
 * pi-claude-code keeps a folder there for each Claude Code it starts, with the system prompt
 * in it, and removes it when that one ends. But it doesn't wait for that when Durable ends a
 * session, so a worker that stops leaves it. In a folder of our own, `removeFiles` gets it.
 *
 * A killed process removes nothing, so the next one does: a folder's name says whose it is.
 */
export function ownFolder(): string {
	if (folder !== undefined) return folder;
	for (const name of readdirSync(tmpdir())) {
		const pid = name.startsWith(FOLDER) ? /^\d+/u.exec(name.slice(FOLDER.length))?.[0] : undefined;
		if (pid !== undefined && !runs(Number(pid))) rmSync(join(tmpdir(), name), { recursive: true, force: true });
	}
	folder = mkdtempSync(join(tmpdir(), `${FOLDER}${process.pid}-`));
	return folder;
}

/** Whether process `pid` is there, whoever's it is. */
function runs(pid: number): boolean {
	try {
		return process.kill(pid, 0);
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/**
 * `import.meta.url` to pi-claude-code is `piClaudeCode.url`: a file beside which its
 * `inert-mcp.mjs` lies, the script Claude Code runs to be told of the tools. Written when a
 * request first needs it.
 */
export const piClaudeCode = {
	get url(): string {
		const script = join(ownFolder(), "inert-mcp.mjs");
		if (!existsSync(script)) writeFileSync(script, INERT_MCP);
		return pathToFileURL(join(ownFolder(), "claude-cli.ts")).href;
	},
};

/** Remove this process's folder: the plugin's last act, once its Claude Codes are told to end. */
export function removeFiles(): void {
	if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
	folder = undefined;
}

const directory = new AsyncLocalStorage<string>();

/**
 * `process.cwd` to pi-claude-code, which starts Claude Code there, and Claude Code tells the
 * model: the directory of the conversation the request is for (`inDirectory`). Outside a
 * request, such as when it's asked for its models, the home directory: never the server's.
 *
 * If the conversation's is gone, as a removed worktree is, this throws, as Node's own does, and
 * pi-claude-code, which asks at each request, ends it with the error: nothing reaches Claude.
 * No other folder stands in for it: what a session may use follows from its folder. Unchecked,
 * the request would wait for good, since pi-claude-code doesn't notice that Claude Code can't
 * start there.
 */
export function requestDirectory(): string {
	const path = directory.getStore();
	if (path === undefined) return homedir();
	if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) return path;
	throw new Error(
		`this session's folder is gone: ${path}. Nothing was sent to Claude, and no other folder is used instead. Once it's back, send a message to go on.`,
	);
}

/** Run `run` with `path` as pi-claude-code's working directory. */
export const inDirectory = <T>(path: string, run: () => T): T => directory.run(path, run);
