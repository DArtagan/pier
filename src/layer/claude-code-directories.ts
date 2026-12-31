// The directory Claude Code runs in, for pier's daemon and for the Roam plugin
// (roam/claude-code/), whose bundle takes this file in (scripts/roam/bundle.ts).
//
// Claude Code tells the model its working directory, as the "primary working directory" of its
// environment block, and pi-claude-code starts it in `process.cwd()`. That's right in pi, one
// session per process, and wrong in a process that serves conversations in many directories.
// Nothing in a pi-ai request carries a directory, so each conversation's is remembered by its
// provider session id, and each request runs in a scope where `requestDirectory` answers it;
// each host puts that in place of pi-claude-code's `process.cwd()` in its own way. A
// provider option for this, upstream, would replace all of it.
import { AsyncLocalStorage } from "node:async_hooks";
import { statSync } from "node:fs";
import type { Context } from "@earendil-works/chord/context";
import type { Provider, SimpleStreamOptions } from "@earendil-works/pi-ai";
import {
	CompactionTask,
	defineExtension,
	type Extension,
	GenerationTask,
	type HookApi,
	hook,
	ProviderDoc,
} from "@earendil-works/pi-durable";

/** Provider session id -> the conversation's directory. */
const directories = new Map<string, string>();
const scope = new AsyncLocalStorage<string>();

/**
 * The directory of the conversation the request under way is for; `outside` a request, what
 * that says.
 *
 * If the conversation's is gone, as a removed worktree is, this throws, as Node's own
 * `process.cwd()` does, and pi-claude-code, which asks at each request, ends it with the
 * error: nothing reaches Claude. No other directory stands in for it: what a conversation may
 * use follows from its directory (docs/principles.md, section 4). Unchecked, the request
 * would wait for good, since pi-claude-code doesn't notice that Claude Code can't start there.
 */
export function requestDirectory(outside: () => string): string {
	const directory = scope.getStore();
	if (directory === undefined) return outside();
	if (statSync(directory, { throwIfNoEntry: false })?.isDirectory()) return directory;
	throw new Error(
		`the working directory is gone: ${directory}. Nothing was sent to Claude, and no other directory is used instead. Once it's back, send a message to go on.`,
	);
}

/** `provider`, with each request run in its conversation's directory. */
export function inConversationDirectories(provider: Provider): Provider {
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

/**
 * The extension that records each conversation's directory, as `directoryOf` finds it, before a
 * request is sent for it. Install it wherever pi-claude-code runs. A conversation with none
 * that Claude Code could start in runs as outside a request.
 */
export function conversationDirectories(
	name: string,
	directoryOf: (api: HookApi, context: Context) => Promise<string | undefined>,
): Extension {
	const remember = async (api: HookApi, context: Context): Promise<undefined> => {
		const provider = await api.snapshot(ProviderDoc, api.conversationId, context);
		if (provider === undefined) return undefined;
		const directory = await directoryOf(api, context);
		if (directory === undefined) directories.delete(provider.sessionId);
		else directories.set(provider.sessionId, directory);
		return undefined;
	};
	return defineExtension({
		name,
		hooks: [
			hook(GenerationTask, { beforeRequest: (_request, api, context) => remember(api, context) }),
			// A summary can be a conversation's first request in this process.
			hook(CompactionTask, { beforeCompact: (_compaction, api, context) => remember(api, context) }),
		],
	});
}
