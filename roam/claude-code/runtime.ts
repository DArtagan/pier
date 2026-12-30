// What pi-claude-code's source finds in place of two things Roam's plugins don't have
// (scripts/roam/bundle.ts puts these names there, and this file in each bundle).
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The text of pi-claude-code's inert-mcp.mjs, which the bundler writes in. */
declare const INERT_MCP: string;

let folder: string | undefined;

/**
 * `import.meta.url` to pi-claude-code is `piClaudeCode.url`: a file beside which its
 * `inert-mcp.mjs` lies, the script Claude Code runs to be told of the tools. Written to a
 * private folder when a request first needs it.
 */
export const piClaudeCode = {
	get url(): string {
		if (folder === undefined) {
			folder = mkdtempSync(join(tmpdir(), "pier-claude-code-"));
			writeFileSync(join(folder, "inert-mcp.mjs"), INERT_MCP);
		}
		return pathToFileURL(join(folder, "claude-cli.ts")).href;
	},
};

/** Remove what `piClaudeCode.url` wrote: the plugin's last act, once no Claude Code runs. */
export function removeFiles(): void {
	if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
	folder = undefined;
}

const directory = new AsyncLocalStorage<string>();

/**
 * `process.cwd` to pi-claude-code, which starts Claude Code there, and Claude Code tells the
 * model: the directory of the conversation the request is for (`inDirectory`). Outside a
 * request, such as when it's asked for its models, the home directory: never the server's.
 */
export const requestDirectory = (): string => directory.getStore() ?? homedir();

/** Run `run` with `path` as pi-claude-code's working directory. */
export const inDirectory = <T>(path: string, run: () => T): T => directory.run(path, run);
