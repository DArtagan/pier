// Claude Code's requests, on a session's worker: pi-claude-code's own provider, told the
// directory each request's conversation works in.
import { type Context, contribute, defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	CompactionTask,
	defineExtension,
	GenerationTask,
	type HookApi,
	hook,
	ProviderDoc,
	type SimpleStreamOptions,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, HeldThings, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ClaudeModels, rowOf } from "./contract.ts";
import {
	closeClaudeProcesses,
	createClaudeCodeProvider,
	inDirectory,
	modelFromDiscovery,
	removeFiles,
} from "./pi-claude-code.worker.js";
import { claudeCode } from "./plugin.ts";

/** A conversation's provider session id -> the directory it works in, on this machine. */
const directories = new Map<string, string>();

/** pi-claude-code's provider, each request in its conversation's directory. */
function provider(): Provider {
	const inner = createClaudeCodeProvider();
	const stream: Provider["streamSimple"] = (model, context, options?: SimpleStreamOptions) => {
		const row = rowOf(model);
		// It keeps what Claude Code calls each model in this process, which never asked for them.
		if (row !== undefined) modelFromDiscovery(row);
		const directory = options?.sessionId === undefined ? undefined : directories.get(options.sessionId);
		const send = () => inner.streamSimple(model, context, options);
		return directory === undefined ? send() : inDirectory(directory, send);
	};
	return { ...inner, stream: stream as Provider["stream"], streamSimple: stream };
}

export default defineFacet((host, self) => {
	thingHarness(self, ClaudeModels);
	self.contribute(ModelProviderCode, [{ kind: ClaudeModels.name, load: async () => provider() }]);

	contribute(host, claudeCode.id("directories"), (part) => {
		const harness = part.registry(SessionHarness);
		const held = part.registry(HeldThings);
		/** Record where the conversation a request is for works, before the request. */
		const remember = async (api: HookApi, context: Context): Promise<undefined> => {
			const state = await api.snapshot(ProviderDoc, api.conversationId, context);
			if (state === undefined) return undefined;
			const at = await harness.value?.location(conversationKey(api.conversationId), context);
			// A folder on another machine isn't one Claude Code can start in, here.
			const machine = [...(held.value?.things.values() ?? [])].flat().find(({ thing }) => thing === at?.machine);
			if (at !== undefined && machine?.kind === ThisDevice.name) directories.set(state.sessionId, at.folder);
			else directories.delete(state.sessionId);
			return undefined;
		};
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: "pier.claude-code",
				hooks: [
					hook(GenerationTask, { beforeRequest: (_request, api, context) => remember(api, context) }),
					// A summary can be a conversation's first request in this process.
					hook(CompactionTask, { beforeCompact: (_compaction, api, context) => remember(api, context) }),
				],
			}),
		]);
		// The warm processes go with the plugin: at a reload, and when the worker stops, idle.
		part.open(
			async () => {},
			() => closeClaudeProcesses().finally(removeFiles),
		);
	});
});
