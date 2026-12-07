// A conversation's marks (src/layer/conversation.ts): its state from its facts, and the
// model's two tools, on a Durable Harness with a faux model in place of Claude.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { type Conversation, createRegistry, type EntryId, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { afterEach, describe, expect, it } from "vitest";
import {
	ConversationMarksDoc,
	ConversationTools,
	cleanName,
	markDone,
	STATE_MARKS,
	standingDone,
	stateOf,
} from "../src/layer/conversation.ts";

const context = BACKGROUND_CONTEXT;

describe("a conversation's state", () => {
	const facts = { blocked: false, working: false, done: false };

	it("is blocked, then working, then waiting, then done, the first that applies", () => {
		expect(stateOf({ ...facts, blocked: true, working: true, done: true })).toBe("blocked");
		expect(stateOf({ ...facts, working: true, answeredAt: 2, readAt: 1, done: true })).toBe("working");
		expect(stateOf({ ...facts, answeredAt: 2, readAt: 1, done: true })).toBe("waiting");
		expect(stateOf({ ...facts, answeredAt: 2, readAt: 2, done: true })).toBe("done");
		expect(stateOf({ ...facts, answeredAt: 2, readAt: 2 })).toBeUndefined();
	});

	it("isn't waiting without a read mark, as p4's isn't unread", () => {
		expect(stateOf({ ...facts, answeredAt: 2 })).toBeUndefined();
		expect(stateOf({ ...facts, answeredAt: 2, readAt: 0 })).toBe("waiting");
	});

	it("is done until a user message comes after the mark", () => {
		const marks = { done: { by: "will" as const, at: 10 as EntryId } };
		expect(standingDone(marks, 9 as EntryId)).toEqual(marks.done);
		expect(standingDone(marks, undefined)).toEqual(marks.done);
		expect(standingDone(marks, 11 as EntryId)).toBeUndefined();
	});

	it("has a mark for each state", () => {
		expect(Object.keys(STATE_MARKS).sort()).toEqual(["blocked", "done", "waiting", "working"]);
	});
});

describe("a name", () => {
	it("is one line, without quotes around it or a period after it", () => {
		expect(cleanName('  "Environment contract\n for pier."  ')).toBe("Environment contract for pier");
		expect(cleanName("Wait...")).toBe("Wait...");
		expect(cleanName("x".repeat(100))).toHaveLength(80);
	});
});

describe("the model's tools", () => {
	const faux = fauxProvider({ models: [{ id: "faux-1" }] });
	let harness: Harness | undefined;

	afterEach(async () => {
		await harness?.close(context);
		harness = undefined;
	});

	async function open(): Promise<Conversation> {
		const models = createModels();
		models.setProvider(faux.provider);
		const registry = createRegistry();
		registry.install(ConversationTools);
		harness = await Harness.open(new MemoryStorage(), { models, registry }, context);
		harness.resume();
		return harness.createConversation(
			{ ownership: { kind: "ownerless" }, agent: { model: { provider: "faux", modelId: "faux-1" } } },
			context,
		);
	}

	/** Send `text`, and wait for the run to answer it. */
	async function send(conversation: Conversation, text: string): Promise<void> {
		const submission = await conversation.submit({ type: "input", content: text }, context);
		await submission.wait(context);
	}

	const marks = async (conversation: Conversation) =>
		(await harness?.snapshot(ConversationMarksDoc, conversation.id, context)) ?? {};

	const newestUser = async (conversation: Conversation) =>
		(await conversation.entries({}, 50, undefined, context)).items.find((entry) => entry.kind === "pi.user")?.id;

	it("conversation_done marks it done, and a user message after undoes it", async () => {
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("conversation_done", { reason: "PR #23 merged" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("Glad to help."),
			fauxAssistantMessage("Back at it."),
		]);
		const conversation = await open();
		await send(conversation, "merged, thanks");
		const marked = await marks(conversation);
		expect(marked.done).toMatchObject({ by: "model", reason: "PR #23 merged" });
		expect(standingDone(marked, await newestUser(conversation))).toBeDefined();

		await send(conversation, "one more thing");
		expect(standingDone(await marks(conversation), await newestUser(conversation))).toBeUndefined();
	});

	it("conversation_name names it, and changes nothing after Will has named it", async () => {
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("conversation_name", { name: "Re-encode the discs." }), {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Named."),
			fauxAssistantMessage(fauxToolCall("conversation_name", { name: "Something else" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("Tried."),
		]);
		const conversation = await open();
		await send(conversation, "start the re-encode");
		expect(await marks(conversation)).toMatchObject({ name: "Re-encode the discs", nameBy: "model" });

		// As `/name` does.
		await conversation.commit(async (tx) => {
			const doc = await tx.doc(ConversationMarksDoc, conversation.id);
			doc.name = "Robin Hood discs";
			doc.nameBy = "will";
		}, context);
		await send(conversation, "and now?");
		expect(await marks(conversation)).toMatchObject({ name: "Robin Hood discs", nameBy: "will" });
		const answer = (await conversation.entries({}, 50, undefined, context)).items.find(
			(entry) => entry.kind === "pi.tool-result",
		);
		expect(JSON.stringify(answer?.model)).toContain("keeps that name");
	});

	it("marks nothing done before anything was sent", async () => {
		const conversation = await open();
		expect(await conversation.commit((tx) => markDone(tx, conversation.id, "will"), context)).toBe(false);
		expect((await marks(conversation)).done).toBeUndefined();
	});
});
