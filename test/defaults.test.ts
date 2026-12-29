// What a new conversation runs with: the daemon's configuration, else the defaults.
import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/host/config.ts";
import { DEFAULT_MODEL, defaultMaxTurns, defaultModel, defaultThinkingLevel } from "../src/host/defaults.ts";

const config = (text: string) => parseConfig(text, "/c.yaml");

describe("defaultMaxTurns", () => {
	it("is 300, unless tools.maxTurns says otherwise, or off for none", () => {
		expect(defaultMaxTurns({})).toBe(300);
		expect(defaultMaxTurns(config("tools: { maxTurns: 50 }"))).toBe(50);
		expect(defaultMaxTurns(config("tools: { maxTurns: off }"))).toBeUndefined();
	});

	it("refuses anything but a whole number 1 or more, or off", () => {
		for (const spec of ["0", "-3", "2.5", "lots", '"50"']) {
			expect(() => config(`tools: { maxTurns: ${spec} }`)).toThrow(/\/tools\/maxTurns/u);
		}
	});
});

describe("defaultModel", () => {
	it("is Claude Opus 5.6 through Claude Code, unless model says otherwise", () => {
		expect(DEFAULT_MODEL).toBe("claude-code/claude-opus-5-6");
		expect(defaultModel({})).toEqual({ provider: "claude-code", modelId: "claude-opus-5-6" });
		expect(defaultModel(config("model: faux/faux-1"))).toEqual({ provider: "faux", modelId: "faux-1" });
	});

	it("keeps a model's own slashes", () => {
		expect(defaultModel(config("model: openrouter/anthropic/claude"))).toEqual({
			provider: "openrouter",
			modelId: "anthropic/claude",
		});
	});

	it("refuses a model that isn't provider/model", () => {
		for (const spec of ["opus", "/opus", "claude-code/"]) {
			expect(() => config(`model: ${spec}`)).toThrow(/\/model expected to match/u);
		}
	});
});

describe("defaultThinkingLevel", () => {
	it("is high, unless thinking says otherwise", () => {
		expect(defaultThinkingLevel({})).toBe("high");
		expect(defaultThinkingLevel(config("thinking: off"))).toBe("off");
	});

	it("refuses one that isn't pi's", () => {
		expect(() => config("thinking: HIGH")).toThrow(/\/thinking/u);
	});
});
