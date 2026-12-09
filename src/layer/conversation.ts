// What a conversation is, beyond its transcript: its name, whether it's done, and how far
// it has been read. Kept in one Durable document per conversation, with two tools that let
// the model name it after its work and mark it done. p4's sessions plugin has the same
// shape (a name per session, `ReadAt` read marks, `markOf` for the status), without the
// tools: p2 had `rename_session`, which `conversation_name` follows.
import type { Context } from "@earendil-works/chord/context";
import {
	type ConversationId,
	defineDoc,
	defineExtension,
	defineTool,
	type EntryId,
	type EntryRecord,
	type Extension,
	type Tx,
} from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";

/** Who named a conversation, or marked it done: the user (`/name`, `/done`), or the model (its tools). */
export type MarkedBy = "user" | "model";

/** A conversation's own marks (`ConversationMarksDoc`). */
// A type, not an interface: Durable's documents are `JsonObject`s, which an interface isn't.
// biome-ignore lint/style/useConsistentTypeDefinitions: as above
export type ConversationMarks = {
	/** What the conversation is for, in a person's words; none until named. */
	name?: string;
	/** Who named it: a name the user gave is never changed by the model. */
	nameBy?: MarkedBy;
	/**
	 * Marked done, at the newest entry then. A user message after `at` makes it ongoing
	 * again (`standingDone`): it's read that way, not cleared, so no crash can leave it.
	 */
	done?: { by: MarkedBy; reason?: string; at: EntryId };
	/**
	 * The newest answer a client has shown, by its timestamp (ms), as p4's `ReadAt`: it
	 * only rises. A client showing a conversation with no answer yet marks 0.
	 */
	readAt?: number;
};

/**
 * Each conversation's marks. Version 1. A fork starts with none: it's a new piece of the
 * conversation, unnamed and unread until shown.
 */
export const ConversationMarksDoc = defineDoc<ConversationMarks>({
	kind: "pier.conversation",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({}),
	checkpointWhen: () => true,
});

/** A conversation's state, the first that applies; none when it's simply ongoing. */
export type ConversationState = "blocked" | "working" | "waiting" | "done";

/**
 * The conversation's done mark, unless a user message came after it: sending a message
 * in a done conversation makes it ongoing again. `newestUser` is the
 * newest user message's entry.
 */
export function standingDone(
	marks: ConversationMarks | undefined,
	newestUser: EntryId | undefined,
): ConversationMarks["done"] {
	const done = marks?.done;
	if (done === undefined || (newestUser !== undefined && newestUser > done.at)) return undefined;
	return done;
}

/** The timestamp of the newest model response among `entries`, in any order: the newest answer. */
export function answeredAt(entries: Iterable<EntryRecord>): number | undefined {
	let newest: number | undefined;
	for (const entry of entries) {
		const message = entry.model?.[0];
		if (message?.role !== "assistant" || typeof message.timestamp !== "number") continue;
		if (newest === undefined || message.timestamp > newest) newest = message.timestamp;
	}
	return newest;
}

/** The newest user message's entry among `entries`, in any order. */
export function newestUserEntry(entries: Iterable<EntryRecord>): EntryId | undefined {
	let newest: EntryId | undefined;
	for (const entry of entries) {
		if (entry.kind !== "pi.user") continue;
		if (newest === undefined || entry.id > newest) newest = entry.id;
	}
	return newest;
}

/** What a conversation's state is worked out from. */
export interface StateFacts {
	/** Durable can't run one of its ordinary tasks. */
	blocked: boolean;
	/** A run is going. */
	working: boolean;
	/** Its newest answer's timestamp (`answeredAt`), if it has one. */
	answeredAt?: number | undefined;
	/** Its read mark (`ConversationMarks.readAt`). */
	readAt?: number | undefined;
	/** Marked done, and nothing sent since (`standingDone`). */
	done: boolean;
}

/**
 * A conversation's state, in this priority, as p4's `markOf`: blocked, working, waiting
 * (idle, with an answer newer than its read mark), done, else none: ongoing. With no read
 * mark it's never waiting, so a conversation from before read marks starts quiet.
 */
export function stateOf(facts: StateFacts): ConversationState | undefined {
	if (facts.blocked) return "blocked";
	if (facts.working) return "working";
	const { readAt, answeredAt: answered } = facts;
	if (readAt !== undefined && answered !== undefined && answered > readAt) return "waiting";
	return facts.done ? "done" : undefined;
}

/** A state's mark, as the dialogue, `pier list` and the pane's title show it. */
export const STATE_MARKS: Record<ConversationState, string> = {
	blocked: "⚠",
	working: "●",
	waiting: "◆",
	done: "✓",
};

/** At most this long, as the dialogue and a pane's title have room for. */
export const NAME_LENGTH = 80;

/** `text` as a name: one line, without quotes around it or a period after it. */
export function cleanName(text: string): string {
	return text
		.replace(/\s+/gu, " ")
		.trim()
		.replace(/^["'“‘`]+|["'”’`]+$/gu, "")
		.replace(/(?<!\.)\.$/u, "")
		.trim()
		.slice(0, NAME_LENGTH);
}

/** Mark `conversation` done in `tx`, at its newest entry; false if it has none. */
export async function markDone(tx: Tx, conversation: ConversationId, by: MarkedBy, reason?: string): Promise<boolean> {
	const at = await tx.latestEntryId(conversation);
	if (at === undefined) return false;
	const marks = await tx.doc(ConversationMarksDoc, conversation);
	marks.done = { by, ...(reason === undefined ? {} : { reason }), at };
	return true;
}

const DONE_DESCRIPTION = [
	"Mark this conversation done: the work it was for is finished and nothing is left for the user to answer or decide.",
	'Call it when the user closes the work ("thanks, that\'s all", "merged", "clean up the worktree" once that\'s done),',
	"or when your answer finishes the work and asks nothing. Don't call it when your answer ends in a question, offers a",
	"next step, or leaves anything running or waiting. It only files the conversation away: the user can still come back",
	"to it, and a new message reopens it.",
].join(" ");

const NAME_DESCRIPTION = [
	"Name this conversation after the work it's for, in words the user would use to find it again",
	'("Re-encode the Robin Hood discs", "Environment contract for pier"): not the step in hand, and not the first',
	"message's words. Call it in your first turn when the conversation has no name and its first message doesn't say",
	"plainly what the work is, and whenever the work becomes a different piece of work. Never call it for steps,",
	"fixes, follow-ups or progress within the same work. A short noun or verb phrase of 3 to 8 words, no quotes, no",
	"trailing period. A name the user gave stays: the tool then changes nothing.",
].join(" ");

const textOutput = (value: string) => [{ type: "text" as const, text: value }];

/** The model marks the conversation done. Marking twice is marking once, so it may rerun. */
export const ConversationDone = defineTool({
	name: "conversation_done",
	description: DONE_DESCRIPTION,
	parameters: obj({
		reason: str({ minLength: 1, maxLength: 200, description: "One line: why the work is finished" }),
	}),
	replay: "safe",
	async execute({ reason }, api, context: Context) {
		const line = reason.replace(/\s+/gu, " ").trim();
		await api.commit((tx) => markDone(tx, api.conversationId, "model", line), context);
		return {
			output: textOutput("Marked done. The user's next message reopens it."),
			details: { reason: line },
		};
	},
});

/** The model names the conversation, unless the user has. Naming twice is naming once, so it may rerun. */
export const ConversationName = defineTool({
	name: "conversation_name",
	description: NAME_DESCRIPTION,
	parameters: obj({
		name: str({ minLength: 1, maxLength: NAME_LENGTH, description: "3 to 8 words naming the work" }),
	}),
	replay: "safe",
	async execute({ name }, api, context: Context) {
		const wanted = cleanName(name);
		const result = await api.commit(async (tx) => {
			const marks = await tx.doc(ConversationMarksDoc, api.conversationId);
			if (marks.nameBy === "user") return { changed: false, name: marks.name ?? "" };
			if (wanted === "") return { changed: false, name: marks.name ?? "" };
			marks.name = wanted;
			marks.nameBy = "model";
			return { changed: true, name: wanted };
		}, context);
		if (!result.changed && wanted === "") {
			return { output: textOutput("A name needs words; nothing changed."), isError: true, details: result };
		}
		return {
			output: textOutput(
				result.changed
					? `Named "${result.name}".`
					: `The user named this conversation "${result.name}", so it keeps that name.`,
			),
			details: result,
		};
	},
});

/** The tools, as an extension to install in the Harness registry. */
export const ConversationTools: Extension = defineExtension({
	name: "pier.conversation",
	tools: [ConversationDone, ConversationName],
});
