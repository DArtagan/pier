// The system prompt pier sends, and the provider it sends it through, offline: a faux
// model stands in for Claude, and nothing here starts Claude Code.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type Context, getCurrentSystemMessage } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	CLAUDE_CODE_PROVIDER,
	ConversationDirectories,
	loadClaudeCodeProvider,
	scopeCwd,
} from "../src/layer/claude-code.ts";
import { inConversationDirectories } from "../src/layer/claude-code-directories.ts";
import { createPrompt } from "../src/layer/prompt.ts";
import { writeFakeClaude } from "./fake-claude.ts";

const context = BACKGROUND_CONTEXT;

describe("prompt", () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "pier-prompt-"));
	});
	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	/** The system prompt of the first request a conversation in `cwd` makes. */
	async function firstSystemPrompt(cwd: string): Promise<string> {
		const requests: Context[] = [];
		const faux = fauxProvider();
		faux.setResponses([
			(transcript) => {
				requests.push(transcript as unknown as Context);
				return fauxAssistantMessage("ok");
			},
		]);
		const models = createModels();
		models.setProvider(faux.provider);
		const registry = createRegistry();
		// An empty agent dir, so your own AGENTS.md stays out of the test.
		registry.install(createPrompt({ agentDir: join(dir, "agent") }));
		const harness = await Harness.open(new MemoryStorage(), { models, registry }, context);
		try {
			const root = await harness.root(context, { agent: { model: { provider: "faux", modelId: "faux-1" }, cwd } });
			await (await root.submit({ type: "input", content: "hi" }, context)).wait(context);
		} finally {
			await harness.close(context);
		}
		const system = getCurrentSystemMessage(requests[0]?.messages ?? []);
		return [system?.content, ...Object.values(system?.sections ?? {})].join("\n");
	}

	it("carries the project's AGENTS.md and the working directory", async () => {
		await writeFile(join(dir, "AGENTS.md"), "Always answer in haiku.\n");
		const prompt = await firstSystemPrompt(dir);
		expect(prompt).toContain("You are a coding agent");
		expect(prompt).toContain("Always answer in haiku.");
		expect(prompt).toContain(dir);
	});

	it("puts each AGENTS.md in pi's own format: the heading, then the file tagged with its path", async () => {
		await writeFile(join(dir, "AGENTS.md"), "Always answer in haiku.\n");
		const prompt = await firstSystemPrompt(dir);
		expect(prompt).toContain(
			`Project-specific instructions and guidelines:\n\n<project_instructions path="${join(dir, "AGENTS.md")}">\nAlways answer in haiku.\n\n</project_instructions>`,
		);
	});

	it("leaves the project context out when there's none", async () => {
		const prompt = await firstSystemPrompt(dir);
		expect(prompt).not.toContain("AGENTS.md");
	});
});

describe("conversation directories", () => {
	it("runs each request with process.cwd() at its conversation's directory, and nothing else", async () => {
		const dirs = [await mkdtemp(join(tmpdir(), "pier-cwd-a-")), await mkdtemp(join(tmpdir(), "pier-cwd-b-"))];
		const seen: string[] = [];
		const faux = fauxProvider();
		const answer = async () => {
			// As pi-claude-code reads it, after an await inside the request.
			await new Promise((resolve) => setTimeout(resolve, 1));
			seen.push(process.cwd());
			return fauxAssistantMessage("ok");
		};
		faux.setResponses([answer, answer]);
		const models = createModels();
		scopeCwd();
		models.setProvider(inConversationDirectories(faux.provider));
		const registry = createRegistry();
		registry.install(ConversationDirectories);
		const harness = await Harness.open(new MemoryStorage(), { models, registry }, context);
		try {
			for (const cwd of dirs) {
				// biome-ignore lint/performance/noAwaitInLoops: the directories are expected in this order
				const conversation = await harness.createConversation(
					{ ownership: { kind: "ownerless" }, agent: { model: { provider: "faux", modelId: "faux-1" }, cwd } },
					context,
				);
				await (await conversation.submit({ type: "input", content: "hi" }, context)).wait(context);
			}
		} finally {
			await harness.close(context);
			await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
		}
		expect(seen).toEqual(dirs);
		expect(dirs).not.toContain(process.cwd());
	});

	it("ends a request in a directory that's gone, with why, and asks Claude nothing", async () => {
		// pi-claude-code itself, with a fake Claude Code that has a login and fails any request.
		const home = await mkdtemp(join(tmpdir(), "pier-cwd-gone-"));
		const command = process.env.PI_CLAUDE_CODE_COMMAND;
		process.env.PI_CLAUDE_CODE_COMMAND = await writeFakeClaude(home);
		const cwd = join(home, "worktree");
		const models = createModels();
		models.setProvider(await loadClaudeCodeProvider());
		const registry = createRegistry();
		registry.install(ConversationDirectories);
		const harness = await Harness.open(new MemoryStorage(), { models, registry }, context);
		try {
			const model = { provider: CLAUDE_CODE_PROVIDER, modelId: "claude-opus-5-5" };
			const conversation = await harness.createConversation(
				{ ownership: { kind: "ownerless" }, agent: { model, cwd } },
				context,
			);
			await (await conversation.submit({ type: "input", content: "hi" }, context)).wait(context);
			const { items } = await conversation.entries({ order: "descending" }, 1, undefined, context);
			expect(items[0]?.model?.[0]).toMatchObject({
				stopReason: "error",
				errorMessage: expect.stringContaining(`the working directory is gone: ${cwd}.`),
			});
		} finally {
			await harness.close(context);
			if (command === undefined) delete process.env.PI_CLAUDE_CODE_COMMAND;
			else process.env.PI_CLAUDE_CODE_COMMAND = command;
			await rm(home, { recursive: true, force: true });
		}
	});
});

describe("pi-claude-code", () => {
	// Its own list, before Claude Code is asked for the rest (`claude-code-models.test.ts`).
	it("loads and registers its models without starting Claude Code", async () => {
		const models = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
		models.registerNativeProvider(await loadClaudeCodeProvider());
		expect(models.getModels(CLAUDE_CODE_PROVIDER).map((model) => model.id)).toContain("claude-opus-5-5");
	});
});
