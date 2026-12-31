// The models the daemon offers through Claude Code: pi-claude-code's own list, and what
// Claude Code says it offers when asked at startup. A fake `claude` answers, so nothing
// here reaches Claude.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODEL } from "../src/host/defaults.ts";
import { CLAUDE_CODE_PROVIDER, loadClaudeCodeProvider, refreshClaudeCodeModels } from "../src/layer/claude-code.ts";
import { type ListedModel, writeFakeClaude } from "./fake-claude.ts";

/** Claude Code's list, as 2.1.354 gives it: Opus 5.6 among its models. */
const OFFERED: ListedModel[] = [
	{ value: "default", resolvedModel: "claude-opus-5-6", displayName: "Default", description: "Opus 5.6" },
	{ value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "For complex work" },
	{ value: "claude-opus-5-5", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "Opus 5.5" },
	{ value: "sonnet", resolvedModel: "claude-sonnet-5-6", displayName: "Sonnet", description: "Efficient" },
];

describe("Claude Code's models", () => {
	let dir: string;
	let command: string | undefined;
	const made: ModelRuntime[] = [];
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "pier-claude-models-"));
		command = process.env.PI_CLAUDE_CODE_COMMAND;
	});
	afterEach(async () => {
		// Its writes to the store finish first, or they land in a directory being removed.
		await Promise.all(made.splice(0).map((each) => each.dispose()));
		if (command === undefined) delete process.env.PI_CLAUDE_CODE_COMMAND;
		else process.env.PI_CLAUDE_CODE_COMMAND = command;
		await rm(dir, { recursive: true, force: true });
	});

	/** A model runtime as the daemon makes one, its store in `dir`, and Claude Code a fake listing `models`. */
	async function runtime(models: ListedModel[] | "fail" | "silent"): Promise<ModelRuntime> {
		process.env.PI_CLAUDE_CODE_COMMAND = await writeFakeClaude(dir, models);
		const created = await ModelRuntime.create({
			modelsPath: join(dir, "models.json"),
			allowModelNetwork: false,
			refreshOnCreate: false,
		});
		created.registerNativeProvider(await loadClaudeCodeProvider());
		made.push(created);
		return created;
	}
	const ids = (models: ModelRuntime) => models.getModels(CLAUDE_CODE_PROVIDER).map((model) => model.id);

	it("start with pi-claude-code's own list, which doesn't have the default", async () => {
		const models = await runtime(OFFERED);
		expect(ids(models)).toContain("claude-opus-5-5");
		expect(ids(models)).not.toContain("claude-opus-5-6");
	});

	it("take what Claude Code offers when asked, with pi's figures for each", async () => {
		const models = await runtime(OFFERED);
		expect(await refreshClaudeCodeModels(models)).toBeUndefined();
		expect(ids(models)).toEqual(expect.arrayContaining(["claude-opus-5-6", "claude-sonnet-5-6"]));
		expect(`${CLAUDE_CODE_PROVIDER}/claude-opus-5-6`).toBe(DEFAULT_MODEL);
		// From pi-ai's Anthropic catalog: without it, pi-claude-code guesses $0 and 200k.
		const opus = models.getModel(CLAUDE_CODE_PROVIDER, "claude-opus-5-6");
		expect(opus?.name).toBe("Claude Opus 5.6");
		expect(opus?.contextWindow).toBe(1_000_000);
		expect(opus?.cost).toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
		expect(opus?.thinkingLevelMap?.off).toBeNull();
	});

	it("are asked for again when another refresh of pi's cut the first short", async () => {
		const models = await runtime(OFFERED);
		// As the one registering a provider starts, when it gets going after ours: pi ends ours, and says nothing.
		const asked = refreshClaudeCodeModels(models);
		await new Promise((resolve) => setTimeout(resolve, 30));
		await models.refresh({ allowNetwork: false });
		expect(await asked).toBeUndefined();
		expect(ids(models)).toContain("claude-opus-5-6");
	});

	it("are kept, so the next start has them though Claude Code can't be asked", async () => {
		await refreshClaudeCodeModels(await runtime(OFFERED));
		const models = await runtime("fail");
		expect(await refreshClaudeCodeModels(models)).toMatch(/model discovery failed/u);
		expect(ids(models)).toContain("claude-opus-5-6");
	});

	it("stay pi-claude-code's own list when Claude Code can't be asked, and say why", async () => {
		const models = await runtime("fail");
		expect(await refreshClaudeCodeModels(models)).toMatch(/model discovery failed/u);
		expect(ids(models)).toContain("claude-opus-5-5");
		expect(ids(models)).not.toContain("claude-opus-5-6");
	});

	it("are given up on past the deadline, so a Claude Code that never answers doesn't hold the daemon", async () => {
		const models = await runtime("silent");
		const started = Date.now();
		expect(await refreshClaudeCodeModels(models, 500)).toBe("no answer within 0.5 s");
		expect(Date.now() - started).toBeLessThan(2_000);
		expect(ids(models)).toContain("claude-opus-5-5");
	});
});
