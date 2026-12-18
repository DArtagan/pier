// What a new conversation runs with: the daemon's configuration (`config.ts`), else these defaults.
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { CLAUDE_CODE_PROVIDER } from "../layer/claude-code.ts";
import type { Config } from "./config.ts";

/**
 * The model when the configuration names none: Claude Opus through Claude Code, as pi's own
 * default for Anthropic (`defaultModelPerProvider`, `claude-opus-5-5` in pi 1.9.0), on the
 * one provider pier always has. Kept by hand: pi-claude-code's catalog has a `default`
 * entry, but it's whatever Claude Code's own default is that day, and pier's gate and
 * prompt-cache figures assume a fixed model.
 */
export const DEFAULT_MODEL = `${CLAUDE_CODE_PROVIDER}/claude-opus-5-5`;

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
 * `tools.maxTurns`, a whole number 1 or more, or `off` for none; else 300. Will's longest
 * run by 2026-12-10 took 173 rounds, and 95% of them 52 or fewer, so 300 stops a loop, not
 * a long task.
 */
export function defaultMaxTurns(config: Config = {}): number | undefined {
	const turns = config.tools?.maxTurns ?? 300;
	return turns === "off" ? undefined : turns;
}
