// The terminal client's slash commands, and pi's autocomplete menu for them: typing `/`
// lists the commands, more letters filter them, and a space after a command lists its
// arguments (`/thinking ` lists the levels). The menu is pi-tui's own
// (`CombinedAutocompleteProvider`, drawn by the editor), as pi's is; pier supplies the
// commands and their arguments' completions, as pi's `createBaseAutocompleteProvider` does.
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { CustomEditor } from "@earendil-works/pi-coding-agent";
import type { EntryId } from "@earendil-works/pi-durable";
import {
	type AutocompleteItem,
	CombinedAutocompleteProvider,
	fuzzyFilter,
	getKeybindings,
	matchesKey,
	type SelectListTheme,
	type SlashCommand,
} from "@earendil-works/pi-tui";
import { type ConversationState, STATE_MARKS } from "../layer/conversation.ts";
import type { Backend } from "./connection.ts";
import type { ConversationSummary, ModelSummary } from "./protocol.ts";

/** The commands whose argument is picked from a menu; without one, the menu opens. */
export const PICKED = new Set(["model", "thinking", "resume", "fork", "tree"]);

const sgr = (open: number, close: number) => (text: string) => `\x1b[${open}m${text}\x1b[${close}m`;
const dim = sgr(2, 22);
const bold = sgr(1, 22);

const COMMANDS: readonly SlashCommand[] = [
	{ name: "model", description: "Change the model", argumentHint: "<provider/model>" },
	{ name: "thinking", description: "Set the thinking level", argumentHint: "<level>" },
	{ name: "resume", description: "Open another conversation", argumentHint: "<number>" },
	{ name: "fork", description: "A new conversation from before one of your messages", argumentHint: "<message>" },
	{ name: "tree", description: "Switch to another branch of this conversation's forks", argumentHint: "<number>" },
	{ name: "new", description: "Start a new conversation here" },
	{ name: "done", description: "Mark this conversation done; a message sent in it reopens it" },
	{
		name: "name",
		description: "Name this conversation; without a name, the model may name it",
		argumentHint: "[name]",
	},
	{ name: "compact", description: "Summarize earlier messages", argumentHint: "[instructions]" },
	{ name: "earlier", description: "Load earlier messages" },
	{ name: "quit", description: "Leave; a run goes on without you (Esc stops it)" },
	{ name: "exit", description: "The same as /quit" },
	{ name: "help", description: "Keys and commands" },
];

/** pi's descriptions of its thinking levels, its thinking selector's (`LEVEL_DESCRIPTIONS`; not exported). */
const LEVELS: Record<ModelThinkingLevel, string> = {
	off: "No reasoning",
	minimal: "Very brief reasoning",
	low: "Light reasoning",
	medium: "Moderate reasoning",
	high: "Deep reasoning",
	xhigh: "Extra-high reasoning",
	max: "Maximum reasoning",
};

/** What the commands' completions are made from: the daemon's, and the transcript's. */
export interface CommandSource {
	/** The models the daemon can run. */
	models(): Promise<readonly ModelSummary[]>;
	/**
	 * The attached conversation's model and thinking level, from its view, its number, and
	 * the numbers of those the pane showed before it, the latest first, which the dialogue
	 * opens on (`backTo`).
	 */
	current(): {
		model?: { provider: string; modelId: string };
		thinkingLevel?: string;
		number?: number;
		shown?: readonly number[];
	};
	/** Every conversation, newest first. */
	conversations(): Promise<readonly ConversationSummary[]>;
	/** The user messages loaded in the transcript, oldest first. */
	userMessages(): readonly { id: EntryId; text: string }[];
	/** The directory the client runs in. */
	cwd: string;
	/** What's behind the client (`Backend`): by default, all of the commands as they are, and numbers shown. */
	backend?: Pick<Backend, "numbered" | "without" | "descriptions">;
	/**
	 * Called with the row of the dialogue to highlight when it opens (`/resume ` with nothing
	 * typed), as `backTo` picks it. The menu doesn't exist yet when it's called;
	 * `highlightRow` sets it once it does.
	 */
	highlight?(index: number): void;
	/** Called with how many of the dialogue's rows aren't done, and how many there are, each time it lists them (`DialogueCounter`). */
	counted?(notDone: number, total: number): void;
}

/** pi's text to match a model against (`getModelSearchText`; not exported). */
function modelSearchText(model: ModelSummary): string {
	const name = model.name === undefined ? "" : ` ${model.name}`;
	const label = model.label === undefined ? "" : ` ${model.label}`;
	return `${model.id} ${model.provider} ${model.provider}/${model.id} ${model.provider} ${model.id}${name}${label}`;
}

/** pi's demotion of a model among similar matches (`getModelSearchPenalty`; not exported). */
const modelSearchPenalty = (model: ModelSummary): number => (model.rank ?? 0) * 5;

const items = <T>(
	all: readonly T[],
	prefix: string,
	text: (item: T) => string,
	item: (item: T) => AutocompleteItem,
	penalty?: (item: T) => number,
): AutocompleteItem[] | null => {
	const found = fuzzyFilter([...all], prefix, text, penalty);
	return found.length === 0 ? null : found.map(item);
};

/** One line of a message, for a menu. */
const oneLine = (text: string, length = 70) => {
	const line = text.replace(/\s+/gu, " ").trim();
	return line.length > length ? `${line.slice(0, length - 1)}…` : line;
};

/** The thinking levels `model` supports; every level if it isn't known. */
export function thinkingLevels(
	models: readonly ModelSummary[],
	model: { provider: string; modelId: string } | undefined,
) {
	const found = models.find((each) => each.provider === model?.provider && each.id === model?.modelId);
	return found?.thinkingLevels ?? (Object.keys(LEVELS) as ModelThinkingLevel[]);
}

/**
 * The conversations of `current`'s tree of forks, from its root down, each after the one
 * it was forked from, with how deep it is.
 */
export function family(
	conversations: readonly ConversationSummary[],
	current: number,
): { summary: ConversationSummary; depth: number }[] {
	const byNumber = new Map(conversations.map((summary) => [summary.number, summary]));
	let root = byNumber.get(current);
	const seen = new Set<number>();
	while (root?.parent !== undefined && !seen.has(root.number)) {
		seen.add(root.number);
		const parent = byNumber.get(root.parent.number);
		if (parent === undefined) break;
		root = parent;
	}
	if (root === undefined) return [];
	const children = new Map<number, ConversationSummary[]>();
	for (const summary of conversations) {
		if (summary.parent === undefined) continue;
		children.set(summary.parent.number, [...(children.get(summary.parent.number) ?? []), summary]);
	}
	const tree: { summary: ConversationSummary; depth: number }[] = [];
	const visit = (summary: ConversationSummary, depth: number) => {
		tree.push({ summary, depth });
		const below = (children.get(summary.number) ?? []).sort((a, b) => a.number - b.number);
		for (const child of below) visit(child, depth + 1);
	};
	visit(root, 0);
	return tree;
}

/** pi's autocomplete, with pier's commands and their arguments' completions. */
export function commandCompletions(source: CommandSource): CombinedAutocompleteProvider {
	const { backend } = source;
	const numbered = backend?.numbered ?? true;
	const commands = COMMANDS.filter(({ name }) => backend?.without.has(name) !== true).map((command): SlashCommand => {
		const description = backend?.descriptions[command.name];
		return { ...command, ...(description === undefined ? {} : { description }) };
	});
	const complete = (name: string, completions: NonNullable<SlashCommand["getArgumentCompletions"]>) => {
		const command = commands.find((each) => each.name === name);
		if (command !== undefined) command.getArgumentCompletions = completions;
	};
	complete("model", async (prefix) => {
		const current = source.current().model;
		// The current model's provider first (Claude Code's, before pi's own logins), each in the daemon's order.
		const all = await source.models();
		const sorted = [
			...all.filter((model) => model.provider === current?.provider),
			...all.filter((model) => model.provider !== current?.provider),
		];
		return items(
			sorted,
			prefix,
			modelSearchText,
			(model) => {
				// As pi's: the provider, then the label ("preset", "hf cache").
				const from = model.label === undefined ? model.provider : `${model.provider} · ${model.label}`;
				const isCurrent = model.provider === current?.provider && model.id === current.modelId;
				return {
					value: `${model.provider}/${model.id}`,
					label: model.id,
					description: isCurrent ? `${from} (current)` : from,
				};
			},
			modelSearchPenalty,
		);
	});
	complete("thinking", async (prefix) => {
		const { model, thinkingLevel } = source.current();
		const levels = thinkingLevels(await source.models(), model);
		return items(
			levels,
			prefix,
			(level) => level,
			(level) => ({
				value: level,
				label: level,
				description: level === thinkingLevel ? `${LEVELS[level]} (current)` : LEVELS[level],
			}),
		);
	});
	complete("resume", async (prefix) => {
		const { number: current, shown } = source.current();
		const rows = arrange(await source.conversations());
		if (prefix === "") source.highlight?.(backTo(rows, shown ?? [], current));
		// Numbers padded to the widest, so the names line up.
		const numberWidth = Math.max(0, ...rows.map((row) => `#${row.lead.number}`.length));
		// Filtered, the rows stay in their groups, best match first within each, so the
		// conversations not done still come first, and the counter can count them.
		const found = groupedFilter(rows, prefix, numbered);
		source.counted?.(found.filter((row) => row.lead.state !== "done").length, found.length);
		if (found.length === 0) return null;
		return found.map((row) => {
			const { lead } = row;
			const mark = lead.state === undefined ? " " : STATE_MARKS[lead.state];
			const number = numbered ? `${`#${lead.number}`.padEnd(numberWidth)}  ` : "";
			const main = `${mark} ${number}${displayName(row)}`;
			const forks = row.members.length - 1;
			const more = [
				row.members.some((each) => each.number === current) ? "current" : undefined,
				forks === 0 ? undefined : `+${forks} fork${forks === 1 ? "" : "s"}`,
				lead.state === "done" && lead.done?.reason !== undefined ? `done: ${oneLine(lead.done.reason, 50)}` : undefined,
				lead.cwd === source.cwd ? undefined : lead.cwd,
			].filter((part) => part !== undefined);
			const styled = lead.state === "waiting" ? bold(main) : lead.state === "done" ? dim(main) : main;
			return {
				value: String(lead.number),
				// One column, no description: pi-tui gives an argument menu's first column a
				// fixed 32 characters (`DEFAULT_PRIMARY_COLUMN_WIDTH`), which left a gap after
				// the number and cut the name short. Waiting in bold, done dimmed; the menu's own
				// highlight still shows the row picked.
				label: more.length === 0 ? styled : `${styled}${dim(` · ${more.join(" · ")}`)}`,
			};
		});
	});
	complete("fork", (prefix) =>
		items(
			[...source.userMessages()].reverse(),
			prefix,
			(message) => message.text,
			(message) => ({ value: String(message.id), label: oneLine(message.text) }),
		),
	);
	complete("tree", async (prefix) => {
		const current = source.current().number;
		if (current === undefined) return null;
		const now = Date.now();
		return items(
			family(await source.conversations(), current),
			prefix,
			({ summary }) => `${summary.number} ${summary.title ?? ""} ${summary.branch ?? ""} ${summary.latest ?? ""}`,
			// pi-tui's menu cuts its first column at 32 characters: the tree's lines and numbers
			// there, the messages in the second.
			({ summary, depth }) => ({
				value: String(summary.number),
				label: `${depth === 0 ? "" : `${"  ".repeat(depth - 1)}└ `}#${summary.number}`,
				description: [treeLabel(summary), treeDescription(summary, current, now)]
					.filter((part) => part !== "")
					.join(" · "),
			}),
		);
	});
	// pi's file completion (`@`, and Tab) needs `fd`, which pier doesn't fetch as pi does:
	// without it, the provider still completes paths from a directory listing.
	return new CombinedAutocompleteProvider(commands, source.cwd, null);
}

/**
 * A conversation in `/tree`, by what sets it apart: a fork by its first message of its
 * own (all of one conversation's forks share its first message), the root by its first.
 */
export function treeLabel(summary: ConversationSummary): string {
	if (summary.parent === undefined) return oneLine(summary.title ?? "(empty)", 50);
	return summary.branch === undefined ? "(forked, nothing sent yet)" : `→ ${oneLine(summary.branch, 48)}`;
}

/** What else `/tree` says of a conversation: its own messages, its newest, how long ago, and whether it's the one shown. */
export function treeDescription(summary: ConversationSummary, current: number, now: number): string {
	const own = summary.ownMessages;
	return [
		summary.number === current ? "current" : undefined,
		activity(summary),
		own === undefined || own < 2 ? undefined : `${own} messages`,
		summary.latest !== undefined && summary.latest !== summary.branch && summary.latest !== summary.title
			? `latest: ${oneLine(summary.latest, 40)}`
			: undefined,
		summary.active === undefined ? undefined : ago(now - summary.active),
	]
		.filter((part) => part !== undefined)
		.join(" · ");
}

/** A conversation's state, as a word: "blocked", "working", "waiting", "done"; none while it's ongoing. */
export function activity(summary: ConversationSummary): string | undefined {
	return summary.state;
}

/**
 * A row of the dialogue: one family of forks, led by its most pressing member, which the
 * row opens; `/tree` picks among the rest. A family with no forks is its one conversation.
 */
export interface DialogueRow {
	readonly lead: ConversationSummary;
	/** The root first, then its forks. */
	readonly members: readonly ConversationSummary[];
}

/** The dialogue's groups, in order: what wants the user first, what's filed away last. */
const GROUP: Record<ConversationState | "ongoing", number> = {
	waiting: 0,
	working: 1,
	blocked: 1,
	ongoing: 2,
	done: 3,
};
const groupOf = (summary: ConversationSummary) => GROUP[summary.state ?? "ongoing"];

/**
 * `conversations` (newest first, as the daemon lists them) as the dialogue's rows: forks
 * collapsed into their family, families grouped by their lead's state (waiting, then
 * working and blocked, then ongoing, then done), each group newest first. A family's lead
 * is its member in the first group, the newest among those.
 */
export function arrange(conversations: readonly ConversationSummary[]): DialogueRow[] {
	const byNumber = new Map(conversations.map((summary) => [summary.number, summary]));
	const rootOf = (summary: ConversationSummary): number => {
		let at = summary;
		const seen = new Set<number>();
		while (at.parent !== undefined && !seen.has(at.number)) {
			seen.add(at.number);
			const parent = byNumber.get(at.parent.number);
			if (parent === undefined) break;
			at = parent;
		}
		return at.number;
	};
	const families = new Map<number, ConversationSummary[]>();
	for (const summary of conversations) {
		const root = rootOf(summary);
		families.set(root, [...(families.get(root) ?? []), summary]);
	}
	const rows: (DialogueRow & { order: number })[] = [];
	for (const [root, members] of families) {
		// `members` keep the daemon's order, newest first, so the first of the best group is the newest.
		const lead = members.reduce((best, each) => (groupOf(each) < groupOf(best) ? each : best));
		const rootSummary = byNumber.get(root);
		const ordered = [
			...(rootSummary === undefined ? [] : [rootSummary]),
			...members.filter((each) => each.number !== root).sort((a, b) => a.number - b.number),
		];
		rows.push({ lead, members: ordered, order: conversations.indexOf(lead) });
	}
	rows.sort((a, b) => groupOf(a.lead) - groupOf(b.lead) || a.order - b.order);
	return rows.map(({ lead, members }) => ({ lead, members }));
}

/** `rows` that match what's typed, every word, in their groups' order, the best match first within each. */
function groupedFilter(rows: readonly DialogueRow[], prefix: string, numbered: boolean): DialogueRow[] {
	const found = fuzzyFilter([...rows], prefix, (row) => rowSearchText(row, numbered));
	const group = (row: DialogueRow) => groupOf(row.lead);
	// `sort` is stable: within a group, the filter's order stands.
	return found.sort((a, b) => group(a) - group(b));
}

/**
 * The dialogue's counter, in place of pi-tui's `(2/48)`: the rows not done are counted by
 * themselves, `(2/12)`, so the done ones at the end don't swell it; among the done rows,
 * `(✓ 3/36)` counts those. pi-tui's menu draws its counter through the theme's
 * `scrollInfo`, the one public way to change it, which every menu of the editor shares:
 * so only the dialogue's counter is rewritten, while the editor shows `/resume `.
 */
export class DialogueCounter {
	#notDone = 0;
	#total = -1;

	/** The dialogue listed `total` rows, the first `notDone` of them not done. */
	counted(notDone: number, total: number): void {
		this.#notDone = notDone;
		this.#total = total;
	}

	/** pi-tui's counter `text` (`  (2/48)`), as the dialogue shows it when `open`; any other menu's as it is. */
	rewrite(text: string, open: boolean): string {
		const match = /^(\s*)\((\d+)\/(\d+)\)$/u.exec(text);
		if (!open || match === null || Number(match[3]) !== this.#total) return text;
		const [, space = "", at] = match;
		const index = Number(at);
		const done = this.#total - this.#notDone;
		if (index <= this.#notDone) return `${space}(${index}/${this.#notDone})`;
		return `${space}(${STATE_MARKS.done} ${index - this.#notDone}/${done})`;
	}
}

/** `theme`, with the resume dialogue's counter (`DialogueCounter`) while `editor()` shows it. */
export function dialogueTheme(
	theme: SelectListTheme,
	counter: DialogueCounter,
	editor: () => CustomEditor | undefined,
): SelectListTheme {
	return {
		...theme,
		scrollInfo: (text) => theme.scrollInfo(counter.rewrite(text, editor()?.getText().startsWith("/resume ") === true)),
	};
}

/**
 * The row the dialogue opens on, so the key then Enter goes back: the conversation the
 * pane showed latest (`shown`, the latest first) that isn't done, nor the one shown now's
 * family. Going back to a conversation filed away is rarely the point, so a done one is
 * passed over for the one before it. With none, the first row: what wants the user most.
 */
export function backTo(rows: readonly DialogueRow[], shown: readonly number[], current: number | undefined): number {
	const rowOf = (number: number) => rows.findIndex((row) => row.members.some((each) => each.number === number));
	const here = current === undefined ? -1 : rowOf(current);
	for (const number of shown) {
		const at = rowOf(number);
		if (at < 0 || at === here) continue;
		if (rows[at]?.members.find((each) => each.number === number)?.state === "done") continue;
		return at;
	}
	return 0;
}

/** What a row is called: its lead's name, else its family's, else its first message. */
export function displayName(row: DialogueRow): string {
	const named = row.lead.name ?? row.members[0]?.name;
	return oneLine(named ?? row.lead.title ?? "(empty)", 80);
}

/** The conversations whose name has every word of `words`; only those it's the whole of, if any are. */
export function byName(conversations: readonly ConversationSummary[], words: string): ConversationSummary[] {
	const wanted = words.toLowerCase().trim();
	const nameOf = (each: ConversationSummary) => (each.name ?? "").toLowerCase();
	const whole = conversations.filter((each) => nameOf(each) === wanted);
	if (whole.length > 0) return whole;
	return conversations.filter((each) => wanted.split(/\s+/u).every((word) => nameOf(each).includes(word)));
}

/**
 * `pier list`'s lines, a family of forks to a line in the dialogue's order: the state's
 * mark, the number (if `numbered`), the name or first message, how many forks, and with
 * `all`, the directory.
 */
export function listLines(conversations: readonly ConversationSummary[], all: boolean, numbered = true): string[] {
	return arrange(conversations).map((row) => {
		const { lead } = row;
		const mark = lead.state === undefined ? " " : STATE_MARKS[lead.state];
		const forks = row.members.length - 1;
		const parts = [
			...(numbered ? [`${mark} #${lead.number}`, displayName(row)] : [`${mark} ${displayName(row)}`]),
			...(forks === 0 ? [] : [`+${forks} fork${forks === 1 ? "" : "s"}`]),
			...(all && lead.cwd !== undefined ? [lead.cwd] : []),
		];
		return parts.join("  ");
	});
}

/**
 * What typing in the dialogue matches a row against: every member's number, name and first
 * message, the done reason, the directory and the state's word.
 */
function rowSearchText(row: DialogueRow, numbered: boolean): string {
	return [
		...row.members.map((each) => `${numbered ? `#${each.number} ` : ""}${each.name ?? ""} ${each.title ?? ""}`),
		row.lead.done?.reason ?? "",
		row.lead.cwd ?? "",
		row.lead.state ?? "",
	].join(" ");
}

/** "3m ago", "2h ago", "4d ago". */
function ago(ms: number): string {
	const minutes = Math.max(0, Math.round(ms / 60_000));
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

/** pi-tui's editor opens its menu as a key does with this; private in its types, a method in its code. */
interface Triggers {
	tryTriggerAutocomplete?: () => void;
}

/** pi-tui's editor's open menu; private in its types, a field in its code. */
interface OpenMenu {
	autocompleteList?: { setSelectedIndex?: (index: number) => void };
}

/**
 * Highlight row `index` of the editor's open menu. pi-tui's menu opens on its first row, or
 * on one that starts with what's typed (`getBestAutocompleteMatchIndex`), and has no way to
 * say which: a workaround, which a public `setSelectedIndex` on the editor's menu, or an
 * initial index from the provider, would replace (`todos/upstream.md`, pi-tui). Returns
 * whether a menu was open to highlight in.
 */
export function highlightRow(editor: CustomEditor, index: number): boolean {
	const list = (editor as unknown as OpenMenu).autocompleteList;
	if (!editor.isShowingAutocomplete() || typeof list?.setSelectedIndex !== "function") return false;
	list.setSelectedIndex(index);
	return true;
}

/**
 * `highlight` for `CommandSource`: the editor builds its menu from the suggestions as soon
 * as the provider's promise settles, in the microtasks after; a task queued now runs once
 * they're done, and finds the menu there.
 */
export function highlightWhenOpen(editor: CustomEditor, redraw: () => void): (index: number) => void {
	return (index) => {
		setImmediate(() => {
			if (highlightRow(editor, index)) redraw();
		});
	};
}

/**
 * pi's editor, with its menu one step closer to a picker: a command whose argument is
 * picked opens the argument menu once the command is complete (`/thinking ` lists the
 * levels at once, as the menu doesn't by itself after Tab), and Enter on an argument both
 * picks it and sends the command, where pi's editor needs a second Enter.
 */
export function asPicker(editor: CustomEditor): void {
	const handle = editor.handleInput.bind(editor);
	editor.handleInput = (data: string) => {
		const picking =
			editor.isShowingAutocomplete() &&
			/^\/\S+ /u.test(editor.getText()) &&
			getKeybindings().matches(data, "tui.select.confirm");
		const before = editor.getText();
		handle(data);
		const text = editor.getText();
		if (picking && !editor.isShowingAutocomplete()) {
			editor.onSubmit?.(text);
			return;
		}
		if (text !== before) openArguments(editor);
	};
}

/**
 * The key that opens the resume dialogue, `/resume`'s menu, on the conversation shown
 * before: ← on an empty editor. With a draft, ← moves the cursor in it, so the dialogue
 * never opens over one. Esc closes it and leaves the editor empty, as it was; so does
 * anything that takes the editor off `/resume ` (a pick runs it, and clears it).
 */
export class ResumeKey {
	readonly #editor: CustomEditor;
	#open: boolean = false;

	constructor(editor: CustomEditor) {
		this.#editor = editor;
		const handle = editor.handleInput.bind(editor);
		editor.handleInput = (data: string) => {
			if (this.#key(data)) return;
			handle(data);
			if (this.#open && !editor.getText().startsWith("/resume ")) this.#open = false;
		};
	}

	/** Whether the dialogue this key opened is open. */
	get open(): boolean {
		return this.#open;
	}

	/** Open the dialogue. */
	openDialogue(): void {
		if (this.#open) return;
		this.#open = true;
		this.#editor.setText("/resume ");
		openArguments(this.#editor);
	}

	/** Close the dialogue, leaving the editor empty. */
	close(): void {
		if (!this.#open) return;
		this.#open = false;
		this.#editor.setText("");
	}

	/** Take `data` if it's the dialogue's key, or Esc while it's open. */
	#key(data: string): boolean {
		if (this.#open && getKeybindings().matches(data, "tui.select.cancel")) {
			this.close();
			return true;
		}
		// ← itself, not pi-tui's other cursor-left key (Ctrl+B).
		if (!this.#open && matchesKey(data, "left") && this.#editor.getText() === "") {
			this.openDialogue();
			return true;
		}
		return false;
	}
}

/** Open the argument menu if the editor holds just a command whose argument is picked, and a space. */
export function openArguments(editor: CustomEditor): void {
	const command = /^\/(\S+) $/u.exec(editor.getText())?.[1];
	if (command === undefined || !PICKED.has(command) || editor.isShowingAutocomplete()) return;
	(editor as unknown as Triggers).tryTriggerAutocomplete?.();
}
