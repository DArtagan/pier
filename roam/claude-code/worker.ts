// Claude Code's requests, on a session's worker: pi-claude-code's own provider, told the
// directory each request's conversation works in.
import { contribute, defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { HarnessPlugins, HeldThings, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ClaudeModels, rowOf } from "./contract.ts";
import {
	closeClaudeProcesses,
	conversationDirectories,
	createClaudeCodeProvider,
	inConversationDirectories,
	modelFromDiscovery,
	removeFiles,
} from "./pi-claude-code.worker.js";
import { claudeCode } from "./plugin.ts";

/** pi-claude-code's provider, each request in its conversation's directory. */
function provider(): Provider {
	const inner = createClaudeCodeProvider();
	const stream: Provider["streamSimple"] = (model, context, options) => {
		const row = rowOf(model);
		// It keeps what Claude Code calls each model in this process, which never asked for them.
		if (row !== undefined) modelFromDiscovery(row);
		return inner.streamSimple(model, context, options);
	};
	return inConversationDirectories({ ...inner, stream: stream as Provider["stream"], streamSimple: stream });
}

export default defineFacet((host, self) => {
	thingHarness(self, ClaudeModels);
	self.contribute(ModelProviderCode, [{ kind: ClaudeModels.name, load: async () => provider() }]);

	contribute(host, claudeCode.id("directories"), (part) => {
		const harness = part.registry(SessionHarness);
		const held = part.registry(HeldThings);
		part.contribute(HarnessPlugins, [
			conversationDirectories("pier.claude-code", async (api, context) => {
				const at = await harness.value?.location(conversationKey(api.conversationId), context);
				// A folder on another machine isn't one Claude Code can start in, here.
				const machine = [...(held.value?.things.values() ?? [])].flat().find(({ thing }) => thing === at?.machine);
				return machine?.kind === ThisDevice.name ? at?.folder : undefined;
			}),
		]);
		// The warm processes go with the plugin: at a reload, and when the worker stops, idle.
		part.open(
			async () => {},
			() => closeClaudeProcesses().finally(removeFiles),
		);
	});
});
