// What a new conversation runs with: the daemon's environment, over its configuration.
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { MODEL_THINKING_LEVELS, ModelThinkingLevelSchema } from "@earendil-works/pi-ai/providers/model-schema";
import { compile } from "@earendil-works/pi-schema";
import { CLAUDE_CODE_PROVIDER } from "../layer/claude-code.ts";
import type { Config } from "./config.ts";

const isThinkingLevel = compile(ModelThinkingLevelSchema).check;

/**
 * `$PIER_MODEL`, else the configuration's `model`, as `provider/model` (the model may have
 * slashes of its own); else Claude Opus through Claude Code.
 */
export function defaultModel(
	env: NodeJS.ProcessEnv = process.env,
	config: Config = {},
): { provider: string; modelId: string } {
	const name = env.PIER_MODEL ? "PIER_MODEL" : "model";
	const spec = env.PIER_MODEL || config.model || `${CLAUDE_CODE_PROVIDER}/claude-opus-5-5`;
	const slash = spec.indexOf("/");
	if (slash <= 0 || slash === spec.length - 1) throw new Error(`${name} is "${spec}", not provider/model`);
	return { provider: spec.slice(0, slash), modelId: spec.slice(slash + 1) };
}

/**
 * The most tool rounds one run takes, Durable's `maxTurns`: past it the run ends without an
 * answer (`turn_limit`), and a message, or `continue`, goes on. `$PIER_MAX_TURNS`, a
 * whole number 1 or more, or `off` for none; else 300. Will's longest run by 2026-12-10
 * took 173 rounds, and 95% of them 52 or fewer, so 300 stops a loop, not a long task.
 */
export function defaultMaxTurns(env: NodeJS.ProcessEnv = process.env): number | undefined {
	const spec = env.PIER_MAX_TURNS || "300";
	if (spec === "off") return undefined;
	const turns = Number(spec);
	if (!/^\d+$/u.test(spec) || !Number.isSafeInteger(turns) || turns < 1) {
		throw new Error(`PIER_MAX_TURNS is "${spec}", not a whole number 1 or more, or off`);
	}
	return turns;
}

/** `$PIER_THINKING`, else the configuration's `thinking`: one of pi's thinking levels; else high. */
export function defaultThinkingLevel(env: NodeJS.ProcessEnv = process.env, config: Config = {}): ModelThinkingLevel {
	if (!env.PIER_THINKING) return config.thinking ?? "high";
	const level = env.PIER_THINKING;
	if (!isThinkingLevel(level)) {
		throw new Error(`PIER_THINKING is "${level}", not one of ${MODEL_THINKING_LEVELS.join(", ")}`);
	}
	return level;
}
