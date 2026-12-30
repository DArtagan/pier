// Earendil's Claude Code provider (@earendil-works/pi-claude-code): requests go through
// `claude -p` on Claude Code's own login, and pi runs the tools. It's a plain pi-ai
// provider, so it needs no shim on Durable. It ships TypeScript, which Node won't strip
// under node_modules, so it's loaded with jiti, as pi loads it.
import { AsyncLocalStorage } from "node:async_hooks";
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Context as ChordContext } from "@earendil-works/chord/context";
import type { Provider, SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
	AgentDoc,
	CompactionTask,
	defineExtension,
	type Extension,
	GenerationTask,
	type HookApi,
	hook,
	ProviderDoc,
} from "@earendil-works/pi-durable";
import { createJiti } from "jiti";

/** Its provider id: models are `claude-code/<model>`. */
export const CLAUDE_CODE_PROVIDER = "claude-code";

/**
 * The provider, ready for `ModelRuntime.registerNativeProvider()`. It runs the Claude
 * Code named by `PI_CLAUDE_CODE_COMMAND` (default `claude` on the PATH), in the
 * directory of the conversation each request is for, which `ConversationDirectories`
 * records: install it in the Harness too.
 */
export async function loadClaudeCodeProvider(): Promise<Provider> {
	const dir = dirname(createRequire(import.meta.url).resolve("@earendil-works/pi-claude-code/package.json"));
	const jiti = createJiti(import.meta.url, { moduleCache: true });
	const { createClaudeCodeProvider } = await jiti.import<{ createClaudeCodeProvider: () => Provider }>(
		join(dir, "src/provider.ts"),
	);
	return inConversationDirectories(createClaudeCodeProvider());
}

/**
 * Ask Claude Code which models it offers, and add them to `models`, as pi does at startup.
 * pi-claude-code's own list stops at the models it knew when written; Claude Code names
 * every model the login can run, a new one as soon as Claude Code knows it. The answer is
 * kept in `models`' store, and restored first, so a refresh that fails still has the last
 * one. Answers what went wrong, or nothing: a failure leaves the models as they were.
 *
 * Within `deadlineMs`: pi-claude-code's discovery listens for Claude Code's exit only once
 * its output has ended, so an exit that comes first is never heard, and the discovery
 * waits for good (its own 20-second timer sees the process gone, and does nothing). It
 * happened to 4 of 160 discoveries run 16 at a time, none of 160 run one by one.
 */
export async function refreshClaudeCodeModels(models: ModelRuntime, deadlineMs = 30_000): Promise<string | undefined> {
	const { aborted, errors } = await models.refresh({
		providers: [CLAUDE_CODE_PROVIDER],
		allowNetwork: true,
		signal: AbortSignal.timeout(deadlineMs),
	});
	// An aborted refresh reports no error of its own.
	if (aborted) return `no answer within ${deadlineMs / 1000} s`;
	return errors.get(CLAUDE_CODE_PROVIDER)?.message;
}

// Claude Code tells the model its working directory, as the "primary working directory"
// of its environment block, and pi-claude-code starts it in `process.cwd()`. That's right
// in pi, one session per process, and wrong in a daemon that serves conversations in many
// directories: Claude saw the daemon's directory and the conversation's disagree. Nothing
// in a pi-ai request carries a directory, so pier remembers each conversation's, by its
// provider session id, and runs each request in a scope where `process.cwd()` answers it.
// Outside those scopes it answers as always. A provider option for this, upstream, would
// replace all of it.

/** Provider session id -> the conversation's directory. */
const directories = new Map<string, string>();
const scope = new AsyncLocalStorage<string>();
let cwdScoped = false;

function scopeCwd(): void {
	if (cwdScoped) return;
	cwdScoped = true;
	const real = process.cwd.bind(process);
	process.cwd = () => {
		const directory = scope.getStore();
		return directory === undefined ? real() : present(directory);
	};
}

/**
 * `directory`, if it's there. If it's gone, as a removed worktree is, this throws, as Node's own
 * `process.cwd()` does, and pi-claude-code, which asks at each request, ends it with the
 * error: nothing reaches Claude. No other directory stands in for it: what a conversation may
 * use follows from its directory (docs/principles.md, section 4). Unchecked, the request
 * would wait for good, since pi-claude-code doesn't notice that Claude Code can't start there.
 */
function present(directory: string): string {
	if (statSync(directory, { throwIfNoEntry: false })?.isDirectory()) return directory;
	throw new Error(
		`this conversation's directory is gone: ${directory}. Nothing was sent to Claude, and no other directory is used instead. Once it's back, send a message to go on.`,
	);
}

/** `provider`, with each request run in its conversation's directory. Exported for the tests. */
export function inConversationDirectories(provider: Provider): Provider {
	scopeCwd();
	const within = <T>(options: SimpleStreamOptions | undefined, run: () => T): T => {
		const directory = options?.sessionId === undefined ? undefined : directories.get(options.sessionId);
		return directory === undefined ? run() : scope.run(directory, run);
	};
	return new Proxy(provider, {
		get(target, key) {
			const value: unknown = Reflect.get(target, key, target);
			if (typeof value !== "function") return value;
			if (key === "stream" || key === "streamSimple") {
				return (...args: unknown[]) =>
					within(args[2] as SimpleStreamOptions | undefined, () => value.apply(target, args));
			}
			return value.bind(target);
		},
	});
}

/** Record the directory of the conversation a request is for, before the request. */
async function remember(api: HookApi, context: ChordContext): Promise<undefined> {
	const provider = await api.snapshot(ProviderDoc, api.conversationId, context);
	const agent = await api.snapshot(AgentDoc, api.conversationId, context);
	if (provider !== undefined && agent?.cwd !== undefined) directories.set(provider.sessionId, agent.cwd);
	return undefined;
}

/** Tells the provider each conversation's directory. Install it wherever pi-claude-code runs. */
export const ConversationDirectories: Extension = defineExtension({
	name: "pier.conversation-directories",
	hooks: [
		hook(GenerationTask, { beforeRequest: (_request, api, context) => remember(api, context) }),
		// A summary can be a conversation's first request in this process.
		hook(CompactionTask, { beforeCompact: (_compaction, api, context) => remember(api, context) }),
	],
});
