// What a new conversation runs with: the daemon's configuration (`config.ts`), else these defaults.
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { CLAUDE_CODE_PROVIDER } from "../layer/claude-code.ts";
import type { Config } from "./config.ts";

/**
 * The model when the configuration names none: the newest Claude Opus, through Claude Code,
 * the one provider pier always has. Ahead of pi's own default for Anthropic
 * (`defaultModelPerProvider`), which stayed on Opus 5.5 when pi added 5.6, and of
 * pi-claude-code's own list: the daemon asks Claude Code for its models at startup, and
 * this one comes from that answer. Kept by hand: pi-claude-code's catalog has a `default`
 * entry, but it's whatever Claude Code's own default is that day, and pier's gate and
 * prompt-cache figures assume a fixed model.
 */
export const DEFAULT_MODEL = `${CLAUDE_CODE_PROVIDER}/claude-opus-5-6`;

/** The configuration's `model`, as `provider/model` (the model may have slashes of its own); else `DEFAULT_MODEL`. */
export function defaultModel(config: Config = {}): { provider: string; modelId: string } {
	const spec = config.model ?? DEFAULT_MODEL;
	// The schema already refuses a `model` without a provider and a model; this keeps the types honest.
	const slash = spec.indexOf("/");
	if (slash <= 0 || slash === spec.length - 1) throw new Error(`model is "${spec}", not provider/model`);
	return { provider: spec.slice(0, slash), modelId: spec.slice(slash + 1) };
}

/** The configuration's `thinking`, one of pi's thinking levels (the schema checks); else high. */
export function defaultThinkingLevel(config: Config = {}): ModelThinkingLevel {
	return config.thinking ?? "high";
}

/**
 * The most tool rounds one run takes, Durable's `maxTurns`: past it the run ends without an
 * answer (`turn_limit`), and a message, or `continue`, goes on. The configuration's
 * `tools.maxTurns`, a whole number 1 or more, or `off` for none; else 300: well above the
 * longest runs seen in daily use, so it stops a loop, not a long task.
 */
export function defaultMaxTurns(config: Config = {}): number | undefined {
	const turns = config.tools?.maxTurns ?? 300;
	return turns === "off" ? undefined : turns;
}
