// The provider, as Roam knows it: one model provider in Pi, whose login is the `claude` command's own.
import { type Api, type Model, obj, type Provider, type Static, str } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import type { DiscoveredClaudeModel } from "./pi-claude-code.server.js";
import { claudeCode } from "./plugin.ts";

/** What Claude Code last said of itself: a sentence for people, empty while all is well. */
export const Problem = str();
export type Problem = Static<typeof Problem>;

/**
 * Claude Code's models. One, made by the plugin: there's one `claude` and one login on the
 * machine, so nothing to add by hand, and `pi.json` can name it as the default's provider
 * (`{ "thing": "pier.claude-code.models" }`).
 */
export const ClaudeModels = claudeCode.thing("models", {
	implements: ModelProvider,
	version: 1,
	state: { problem: Problem, plan: str() },
	ticks: {},
	input: obj({}),
	seed: { name: "Claude Code", input: {} },
});

/** pi-claude-code's provider id, which pier's stored conversations name too. */
export const CLAUDE_CODE = "claude-code" as ProviderTypeId & Provider["id"];

/**
 * `model` as the server gives it to a session's worker: with Claude Code's own row of it,
 * from which pi-claude-code learns how to name the model to Claude Code and what it
 * supports, in the process that sends the request. Without `promptCache`: pi-claude-code's
 * entries last an hour as it is, and Roam would send requests to keep them warm.
 */
export function withRow({ promptCache: _, ...model }: Model<Api>, row: DiscoveredClaudeModel): Model<Api> {
	return { ...model, compat: { claudeCode: row } } as unknown as Model<Api>;
}

/** Claude Code's row of `model`, as `withRow` put it there. */
export function rowOf(model: Model<Api>): DiscoveredClaudeModel | undefined {
	return (model.compat as { claudeCode?: DiscoveredClaudeModel } | undefined)?.claudeCode;
}
