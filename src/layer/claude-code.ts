// Earendil's Claude Code provider (@earendil-works/pi-claude-code): requests go through
// `claude -p` on Claude Code's own login, and pi runs the tools. It's a plain pi-ai
// provider, so it needs no shim on Durable. It ships TypeScript, which Node won't strip
// under node_modules, so it's loaded with jiti, as pi loads it.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Provider } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AgentDoc, type Extension } from "@earendil-works/pi-durable";
import { createJiti } from "jiti";
import { conversationDirectories, inConversationDirectories, requestDirectory } from "./claude-code-directories.ts";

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
	scopeCwd();
	return inConversationDirectories(countingAnswers(createClaudeCodeProvider()));
}

/** How many times Claude Code has been asked for its models, and answered. */
let answers = 0;

/** `provider`, which counts its answers: pi says nothing of a refresh that never asked. */
function countingAnswers(provider: Provider): Provider {
	const refreshModels = provider.refreshModels?.bind(provider);
	if (refreshModels === undefined) return provider;
	return {
		...provider,
		refreshModels: async (context) => {
			await refreshModels(context);
			if (context.allowNetwork && !context.signal.aborted) answers += 1;
		},
	};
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
 *
 * Asked twice if need be. Registering the provider starts a refresh of pi's own, which nothing
 * can wait for, and of two refreshes of a provider pi ends the earlier, without an error. On a
 * busy machine that can be this one, and the daemon then refused to start: the default model
 * was one only Claude Code knew. There's one such refresh, so a second question is answered.
 */
export async function refreshClaudeCodeModels(models: ModelRuntime, deadlineMs = 30_000): Promise<string | undefined> {
	const signal = AbortSignal.timeout(deadlineMs);
	const before = answers;
	for (let tries = 0; tries < 2; tries++) {
		// biome-ignore lint/performance/noAwaitInLoops: the second only if the first wasn't asked
		const { aborted, errors } = await models.refresh({
			providers: [CLAUDE_CODE_PROVIDER],
			allowNetwork: true,
			signal,
		});
		// An aborted refresh reports no error of its own.
		if (aborted) return `no answer within ${deadlineMs / 1000} s`;
		const error = errors.get(CLAUDE_CODE_PROVIDER);
		if (error !== undefined) return error.message;
		if (answers > before) return undefined;
	}
	return "pi ended the question twice, for refreshes of its own";
}

let cwdScoped = false;

/**
 * Have `process.cwd()` answer the conversation's directory inside a request, which is where
 * pi-claude-code starts Claude Code (claude-code-directories.ts). Elsewhere it answers as always.
 */
export function scopeCwd(): void {
	if (cwdScoped) return;
	cwdScoped = true;
	const real = process.cwd.bind(process);
	process.cwd = () => requestDirectory(real);
}

/** Tells the provider each conversation's directory. Install it wherever pi-claude-code runs. */
export const ConversationDirectories: Extension = conversationDirectories(
	"pier.conversation-directories",
	async (api, context) => (await api.snapshot(AgentDoc, api.conversationId, context))?.cwd,
);
