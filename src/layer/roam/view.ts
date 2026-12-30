// Roam's view of a conversation as pier's client draws it. It's Durable's own view, except
// that an input is an entry of Roam's kind, whose message the model reads with who sent it
// before the words, and that images are references. These make them what Durable alone would
// have stored: a `pi.user` entry with the words, and text in an image's place.
import type { AgentState, ConversationView, EntryRecord, InboxState } from "@earendil-works/pi-durable";
import { INPUT_ENTRY, inputAuthor, saidParts } from "./api.ts";

type Part = { readonly type: string } & Readonly<Record<string, unknown>>;

/** An entry as the client draws it: itself, when Roam changed nothing in it. Each is worked out once. */
export function shownEntry(entry: EntryRecord): EntryRecord {
	const known = shown.get(entry);
	if (known !== undefined) return known;
	const made = isInput(entry) ? userEntry(entry) : withoutImages(entry);
	shown.set(entry, made);
	return made;
}
const shown = new WeakMap<EntryRecord, EntryRecord>();

/** An input the harness placed, whoever sent it: a person, or (with a kind of its own, too) an agent or a plugin. */
const isInput = (entry: EntryRecord) => entry.kind === INPUT_ENTRY || inputAuthor(entry) !== undefined;

function userEntry(entry: EntryRecord): EntryRecord {
	const message = entry.model?.[0];
	if (message?.role !== "user") return entry;
	const content = saidBy(entry, message.content);
	return { ...entry, kind: "pi.user", model: [{ ...message, content }] } as EntryRecord;
}

/** What an input says, for a person: its words, after who sent it when that isn't a person. */
function saidBy(entry: { readonly kind: string; readonly data?: unknown }, content: unknown): string {
	const parts = Array.isArray(content) ? (saidParts(content, entry) as readonly Part[]) : [];
	const said = parts.map((part) => (part.type === "text" ? String(part.text) : imageText(part))).join("");
	const author = inputAuthor(entry);
	return author === undefined || author.kind === "person" ? said : `[${author.name}] ${said}`;
}

function withoutImages(entry: EntryRecord): EntryRecord {
	const changed = entry.model?.some(
		(message) => Array.isArray(message.content) && (message.content as unknown as readonly Part[]).some(isImage),
	);
	if (changed !== true) return entry;
	const model = entry.model?.map((message) => {
		if (!Array.isArray(message.content)) return message;
		const content = (message.content as unknown as readonly Part[]).map((part) =>
			isImage(part) ? { type: "text", text: imageText(part) } : part,
		);
		return { ...message, content };
	});
	return { ...entry, model } as EntryRecord;
}

const isImage = (part: Part) => part.type === "image";

/** An image in pi's words for one a terminal can't show. */
function imageText({ mimeType, width, height }: Part): string {
	const size = typeof width === "number" && typeof height === "number" ? ` ${width}x${height}` : "";
	return `[Image: [${String(mimeType)}]${size}]`;
}

/** What the session has chosen for its conversation, which its worker takes up only as it next runs. */
export interface Chosen {
	readonly model?: { readonly provider: string; readonly modelId: string };
	readonly thinkingLevel?: string;
	readonly cwd?: string;
}

/** `view` as the client draws it, with `chosen` in place of what the agent last ran with. */
export function shownView(view: ConversationView, chosen: Chosen): ConversationView {
	const inbox = view.docs["pi.inbox"] as unknown as InboxState | undefined;
	const docs: Record<string, unknown> = {
		...view.docs,
		"pi.agent": { ...(view.docs["pi.agent"] as AgentState | undefined), ...chosen },
	};
	if (inbox !== undefined) docs["pi.inbox"] = { ...inbox, items: inbox.items.map(shownQueued) };
	return { ...view, entries: view.entries.map(shownEntry), docs } as unknown as ConversationView;
}

/** An item of Durable's inbox, as far as this reads it. */
interface Queued {
	readonly id: number;
	readonly mode: string;
	readonly content?: unknown;
	readonly entry?: EntryRecord;
}

function shownQueued(item: unknown): unknown {
	const { mode, content, entry } = item as Queued;
	return mode === "write" || entry === undefined ? item : { ...(item as Queued), content: saidBy(entry, content) };
}

/** The queued messages a person sent, oldest first: what Alt+Up may take back. */
export function queuedByPeople(view: ConversationView): { item: number; said: string }[] {
	const inbox = view.docs["pi.inbox"] as unknown as { items?: readonly Queued[] } | undefined;
	return (inbox?.items ?? []).flatMap(({ id, mode, content, entry }) =>
		mode !== "write" && entry !== undefined && inputAuthor(entry)?.kind === "person"
			? [{ item: id, said: saidBy(entry, content) }]
			: [],
	);
}
