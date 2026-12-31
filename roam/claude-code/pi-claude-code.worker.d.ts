// The worker's bundle has the server's names, on the worker's part of Roam's API, and what the
// plugin shares with pier's daemon (src/layer/claude-code-directories.ts).
import type { Context, Provider } from "@earendil-works/pi-roam/v1";
import type { Extension, HookApi } from "@earendil-works/pi-roam/v1/worker";

export * from "./pi-claude-code.server.js";

/** `provider`, with each request run in its conversation's directory. */
export function inConversationDirectories(provider: Provider): Provider;
/** The extension that records each conversation's directory, as `directoryOf` finds it, before its requests. */
export function conversationDirectories(
	name: string,
	directoryOf: (api: HookApi, context: Context) => Promise<string | undefined>,
): Extension;
