// A stand-in for Claude Code, for what starts pier's daemon without reaching Claude: it
// answers `claude auth status` as logged in, and the model list as Claude Code does when
// pi-claude-code asks (`discoverClaudeModels`), and fails every request. The daemon asks for
// the list at startup, and refuses a default model that isn't on it.
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_MODEL } from "../src/host/defaults.ts";
import { CLAUDE_CODE_PROVIDER } from "../src/layer/claude-code.ts";

/** A model as Claude Code lists it, answering `initialize`. */
export interface ListedModel {
	value: string;
	resolvedModel?: string;
	displayName: string;
	description: string;
}

/** The default model, as Claude Code 2.1.354 and later list it. */
export const DEFAULT_LISTED: readonly ListedModel[] = [
	{
		value: DEFAULT_MODEL.slice(`${CLAUDE_CODE_PROVIDER}/`.length),
		displayName: "Opus",
		description: "For complex work and everyday tasks",
	},
];

/**
 * The fake's source: `models` is what it lists, `"fail"` fails the list too, `"silent"`
 * never answers it. It closes its output well before it exits, as Claude Code does:
 * pi-claude-code never hears an exit that comes before the output's end, and waits for good
 * (`refreshClaudeCodeModels`).
 */
export function fakeClaudeSource(models: readonly ListedModel[] | "fail" | "silent"): string {
	const listing = typeof models === "string" ? undefined : models;
	return `#!/usr/bin/env node
// Exits once the answer is written: an exit straight after a write to a pipe can drop it,
// and pi-claude-code then takes Claude Code as logged out and asks it nothing.
if (process.argv[2] === "auth") {
	const status = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" });
	process.stdout.end(status + "\\n", () => process.exit(0));
} else {
const listing = ${JSON.stringify(listing ?? null)};
const silent = ${models === "silent"};
if (silent) setInterval(() => {}, 1000);
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
	if (silent) return;
	const lines = input.split("\\n").filter((line) => line.trim() !== "");
	const asked = lines.length > 0 && JSON.parse(lines[0]).request?.subtype === "initialize" && input.includes("model-catalog-probe");
	// A request, or a list it's to fail: nothing on stdout, and an error.
	if (!asked || listing === null) {
		process.stderr.write("fake claude: no requests here\\n");
		return process.stdout.end(() => setTimeout(() => process.exit(3), 200));
	}
	const answer = { type: "control_response", response: { subtype: "success", request_id: JSON.parse(lines[0]).request_id, response: { models: listing } } };
	process.stdout.end(JSON.stringify(answer) + "\\n", () => setTimeout(() => process.exit(0), 200));
});
}
`;
}

/** Write the fake to `dir/claude`, executable; answers its path, for `PI_CLAUDE_CODE_COMMAND`. */
export async function writeFakeClaude(
	dir: string,
	models: readonly ListedModel[] | "fail" | "silent" = DEFAULT_LISTED,
): Promise<string> {
	const path = join(dir, "claude");
	await writeFile(path, fakeClaudeSource(models));
	await chmod(path, 0o755);
	return path;
}
