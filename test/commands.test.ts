// The slash commands' menu, in pi's own editor, driven by keys as a person types them:
// `/` lists the commands, letters filter them, a space lists a command's arguments, the
// arrows move, and Enter picks and sends.
import { stripVTControlCharacters } from "node:util";
import { CustomEditor, getSelectListTheme, initTheme } from "@earendil-works/pi-coding-agent";
import type { EntryId } from "@earendil-works/pi-durable";
import { getKeybindings, type TUI } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import {
	arrange,
	asPicker,
	backTo,
	byName,
	type CommandSource,
	commandCompletions,
	DialogueCounter,
	type DialogueRow,
	dialogueTheme,
	displayName,
	family,
	highlightRow,
	highlightWhenOpen,
	listLines,
	ResumeKey,
} from "../src/host/commands.ts";
import type { ConversationSummary, ModelSummary } from "../src/host/protocol.ts";
import { installKeybindings } from "../src/host/tool-calls.ts";
import { bindFollowUp, fillHistory } from "../src/host/tui.ts";

const MODELS: ModelSummary[] = [
	{ provider: "claude-code", id: "claude-opus-5-5", thinkingLevels: ["low", "medium", "high", "xhigh", "max"] },
	{ provider: "claude-code", id: "claude-sonnet-5", thinkingLevels: ["off", "low", "medium", "high", "xhigh", "max"] },
];
const CONVERSATIONS: ConversationSummary[] = [
	// A fork of #3 from before its first message: nothing in common with it.
	{
		id: 11 as never,
		number: 5,
		cwd: "/work",
		title: "a fresh start",
		busy: false,
		parent: { number: 3 },
		branch: "a fresh start",
		ownMessages: 1,
		latest: "a fresh start",
	},
	// A fork of #1, which has two messages of its own.
	{
		id: 9 as never,
		number: 3,
		cwd: "/work",
		title: "the first",
		busy: false,
		parent: { number: 1 },
		branch: "a different second",
		ownMessages: 2,
		latest: "and a third",
	},
	{ id: 8 as never, number: 2, cwd: "/elsewhere", title: "somewhere else", busy: true, state: "working" },
	{ id: 7 as never, number: 1, cwd: "/work", title: "the first", busy: false },
];

const source: CommandSource = {
	models: async () => MODELS,
	current: () => ({ model: { provider: "claude-code", modelId: "claude-opus-5-5" }, thinkingLevel: "high", number: 3 }),
	conversations: async () => CONVERSATIONS,
	userMessages: () => [
		{ id: 10 as EntryId, text: "first message" },
		{ id: 20 as EntryId, text: "second message" },
	],
	cwd: "/work",
};

const KEYS = {
	up: "\x1b[A",
	down: "\x1b[B",
	left: "\x1b[D",
	enter: "\r",
	tab: "\t",
	escape: "\x1b",
	ctrlR: "\x12",
	altEnter: "\x1b\r",
	ctrlShiftEnter: "\x1b[13;6u",
};

/** pi's editor, with pier's commands, as the client sets it up; and what it sends. */
function editor(from: CommandSource = source, rows = 10) {
	initTheme();
	installKeybindings();
	const tui = { requestRender() {}, terminal: { rows: 40, columns: 100 } } as unknown as TUI;
	const counter = new DialogueCounter();
	const made = new CustomEditor(
		tui,
		{ borderColor: (text: string) => text, selectList: dialogueTheme(getSelectListTheme(), counter, () => made) },
		getKeybindings() as ConstructorParameters<typeof CustomEditor>[2],
		{ autocompleteMaxVisible: rows },
	);
	made.setAutocompleteProvider(
		commandCompletions({
			...from,
			highlight: highlightWhenOpen(made, () => {}),
			counted: (notDone, total) => counter.counted(notDone, total),
		}),
	);
	asPicker(made);
	const sent: string[] = [];
	made.onSubmit = (text) => {
		sent.push(text.trim());
		made.setText("");
	};
	const followUps: string[] = [];
	bindFollowUp(made, (text) => followUps.push(text));
	return { editor: made, sent, followUps };
}

/** Let the menu's requests (some async) settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function type(target: CustomEditor, keys: string): Promise<void> {
	for (const key of keys) {
		target.handleInput(key);
		// biome-ignore lint/performance/noAwaitInLoops: keys are typed one after another
		await settle();
	}
}

const menu = (target: CustomEditor) => stripVTControlCharacters(target.render(100).join("\n"));

describe("the commands' menu", () => {
	it("lists the commands on /, and filters them as letters follow", async () => {
		const { editor: target } = editor();
		await type(target, "/");
		expect(target.isShowingAutocomplete()).toBe(true);
		expect(menu(target)).toContain("thinking");
		expect(menu(target)).toContain("resume");
		await type(target, "thi");
		expect(menu(target)).toContain("thinking");
		expect(menu(target)).not.toContain("resume");
	});

	it("lists a command's arguments once it's chosen, and Enter on one sends it", async () => {
		const { editor: target, sent } = editor();
		await type(target, "/thi");
		// Tab completes the command, and the levels the model supports open at once.
		target.handleInput(KEYS.tab);
		await settle();
		expect(target.getText()).toBe("/thinking ");
		expect(target.isShowingAutocomplete()).toBe(true);
		const shown = menu(target);
		expect(shown).toContain("xhigh");
		expect(shown).toContain("Deep reasoning");
		expect(shown).toContain("(current)");
		// Opus 5.5 can't turn thinking off.
		expect(shown).not.toMatch(/\boff\b/u);
		target.handleInput(KEYS.down);
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/thinking medium"]);
	});

	it("filters arguments as letters follow the space", async () => {
		const { editor: target, sent } = editor();
		await type(target, "/model son");
		expect(menu(target)).toContain("claude-sonnet-5");
		expect(menu(target)).not.toContain("claude-opus-5-5");
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/model claude-code/claude-sonnet-5"]);
	});

	it("shows a model's label and matches it, and puts a lower rank first among similar matches, as pi does", async () => {
		// llama.cpp's: a preset, and the cached copy of its model file, which pi-ai ranks below it.
		const llama: ModelSummary[] = [
			{ provider: "llama", id: "gemma-4-12b", label: "hf cache", rank: 1, thinkingLevels: ["off"] },
			{ provider: "llama", id: "gemma-4-12b-it", label: "preset", thinkingLevels: ["off"] },
		];
		const { editor: target } = editor({ ...source, models: async () => [...MODELS, ...llama] });
		await type(target, "/model gemma");
		const shown = menu(target);
		expect(shown).toContain("llama · preset");
		expect(shown).toContain("llama · hf cache");
		expect(shown.indexOf("gemma-4-12b-it")).toBeLessThan(shown.indexOf("llama · hf cache"));
		const { editor: byLabel } = editor({ ...source, models: async () => [...MODELS, ...llama] });
		await type(byLabel, "/model hf cache");
		expect(menu(byLabel)).toContain("gemma-4-12b ");
		expect(menu(byLabel)).not.toContain("gemma-4-12b-it");
	});

	it("lists conversations for /resume, forks in their family's row, and filters as letters follow", async () => {
		const { editor: target, sent } = editor();
		await type(target, "/resume ");
		const shown = menu(target);
		// #2 is working; #1, #3 and #5 are one family, led by its newest, #5.
		expect(shown).toMatch(/● #2 {2}somewhere else · \/elsewhere/u);
		expect(shown).toMatch(/#5 {2}a fresh start · current · \+2 forks/u);
		expect(shown).not.toMatch(/#3\b/u);
		expect(shown).not.toMatch(/#1\b/u);
		expect(shown.indexOf("#2")).toBeLessThan(shown.indexOf("#5"));
		await type(target, "else");
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/resume 2"]);
	});

	it("lists your messages for /fork, newest first, and picks one by its entry", async () => {
		const { editor: target, sent } = editor();
		await type(target, "/fork ");
		const shown = menu(target);
		expect(shown.indexOf("second message")).toBeLessThan(shown.indexOf("first message"));
		target.handleInput(KEYS.down);
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/fork 10"]);
	});

	it("sends a command without an argument as it is", async () => {
		const { editor: target, sent } = editor();
		await type(target, "/new");
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/new"]);
	});
});

describe("Alt+Enter", () => {
	it("queues what's typed as a follow-up, and Ctrl+Shift+Enter does too", async () => {
		const { editor: target, sent, followUps } = editor();
		await type(target, "one");
		target.handleInput(KEYS.altEnter);
		await type(target, "two");
		target.handleInput(KEYS.ctrlShiftEnter);
		expect(followUps).toEqual(["one", "two"]);
		expect(sent).toEqual([]);
		expect(target.getText()).toBe("");
		target.handleInput(KEYS.up);
		expect(target.getText()).toBe("two");
	});

	it("takes the picked item with a menu open, as Enter does, instead of queuing what's half typed", async () => {
		const { editor: target, sent, followUps } = editor();
		await type(target, "/model son");
		target.handleInput(KEYS.altEnter);
		await settle();
		expect(followUps).toEqual([]);
		expect(sent).toEqual([]);
		expect(target.getText()).toBe("/model claude-code/claude-sonnet-5");
	});

	it("runs a command, as Enter does, rather than sending it to the model", async () => {
		const { editor: target, sent, followUps } = editor();
		await type(target, "/new");
		target.handleInput(KEYS.altEnter);
		await settle();
		expect(followUps).toEqual([]);
		expect(sent).toEqual(["/new"]);
	});
});

describe("the resume dialogue", () => {
	const at = (number: number, more: Partial<ConversationSummary> = {}): ConversationSummary => ({
		id: number as never,
		number,
		cwd: "/work",
		title: `message of #${number}`,
		busy: false,
		...more,
	});
	// Newest first, as the daemon lists them.
	const LISTED: ConversationSummary[] = [
		at(9, { state: "done", name: "Filed away", done: { by: "model", reason: "PR merged" } }),
		at(8),
		at(7, { state: "waiting", name: "Needs an answer" }),
		at(6, { state: "working", busy: true, parent: { number: 4 } }),
		at(5, { state: "blocked", cwd: "/elsewhere" }),
		at(4, { name: "Its family's name" }),
		at(3, { state: "waiting" }),
		at(2, { state: "done" }),
	];

	it("groups by state, waiting first and done last, each newest first, with forks in their family's row", () => {
		const rows = arrange(LISTED);
		expect(rows.map((row) => row.lead.number)).toEqual([7, 3, 6, 5, 8, 9, 2]);
		// #6 leads its family, as the one working; its name is the family's.
		expect(rows[2]?.members.map((each) => each.number)).toEqual([4, 6]);
		expect(displayName(rows[2] as DialogueRow)).toBe("Its family's name");
		expect(listLines(LISTED, true)).toEqual([
			"◆ #7  Needs an answer  /work",
			"◆ #3  message of #3  /work",
			"● #6  Its family's name  +1 fork  /work",
			"⚠ #5  message of #5  /elsewhere",
			"  #8  message of #8  /work",
			"✓ #9  Filed away  /work",
			"✓ #2  message of #2  /work",
		]);
	});

	/** The dialogue, in a pane showing #8, which showed `shown` before it, the latest first. */
	function dialogue(...shown: number[]) {
		const made = editor({
			...source,
			current: () => ({ number: 8, shown }),
			conversations: async () => LISTED,
		});
		return { ...made, key: new ResumeKey(made.editor) };
	}

	it("passes over a done conversation shown before, for the one before it", async () => {
		const { editor: target, sent } = dialogue(9, 2, 5);
		await type(target, "/resume ");
		expect(menu(target)).toMatch(/→ ⚠ #5/u);
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/resume 5"]);
	});

	it("opens on the first row when everything shown before is done", () => {
		const rows = arrange(LISTED);
		expect(backTo(rows, [9, 2], 8)).toBe(0);
		// Nor the conversation shown now, or one of its family.
		expect(backTo(rows, [8], 8)).toBe(0);
		expect(backTo(rows, [4, 7], 6)).toBe(0);
		expect(backTo(rows, [4, 7], 8)).toBe(2);
	});

	it("counts the conversations not done by themselves, and the done ones apart", async () => {
		// Three rows show, of seven: five not done, then two done.
		const made = editor({ ...source, current: () => ({ number: 8 }), conversations: async () => LISTED }, 3);
		const target = made.editor;
		await type(target, "/resume ");
		expect(menu(target)).toMatch(/\(1\/5\)/u);
		for (let step = 0; step < 4; step++) target.handleInput(KEYS.down);
		expect(menu(target)).toMatch(/\(5\/5\)/u);
		target.handleInput(KEYS.down);
		expect(menu(target)).toMatch(/\(✓ 1\/2\)/u);
		// Filtered, the groups keep their order, done last, and the counter counts what's left:
		// "Filed" matches only the done #9; "#" every row, so all of them.
		target.setText("");
		await type(target, "/resume filed");
		expect(menu(target)).toMatch(/→ ✓ #9/u);
		target.setText("");
		await type(target, "/resume #");
		expect(menu(target)).toMatch(/\(1\/5\)/u);
		// Another menu's counter is pi-tui's own.
		target.setText("");
		await type(target, "/");
		expect(menu(target)).toMatch(/\(1\/\d{2}\)/u);
	});

	it("lines the names up after the numbers, with no gap between", async () => {
		const { editor: target } = dialogue();
		await type(target, "/resume ");
		const shown = menu(target);
		expect(shown).toMatch(/◆ #7 {2}Needs an answer *\n/u);
		expect(shown).toMatch(/⚠ #5 {2}message of #5 · \/elsewhere/u);
	});

	it("opens on the conversation shown before, so Enter goes back to it", async () => {
		const { editor: target, sent } = dialogue(6);
		await type(target, "/resume ");
		expect(menu(target)).toMatch(/→ ● #6/u);
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/resume 6"]);
	});

	it("reaches pi-tui's private menu to highlight a row (a workaround: todos/upstream.md, pi-tui)", async () => {
		const { editor: target } = dialogue();
		expect(highlightRow(target, 1)).toBe(false);
		await type(target, "/resume ");
		// A pi-tui release that renames `autocompleteList` fails here.
		expect(highlightRow(target, 1)).toBe(true);
		expect(menu(target)).toMatch(/→ ◆ #3/u);
	});

	it("opens on the first row when there was none before", async () => {
		const { editor: target } = dialogue();
		await type(target, "/resume ");
		expect(menu(target)).toMatch(/→ ◆ #7/u);
	});

	it("filters as you type, every word required", async () => {
		const { editor: target, sent } = dialogue(6);
		await type(target, "/resume filed pr");
		const shown = menu(target);
		expect(shown).toContain("#9");
		expect(shown).not.toContain("#7");
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/resume 9"]);
	});

	it("opens with ← on an empty editor, and ← moves the cursor in a draft", async () => {
		const { editor: target, sent, key } = dialogue(6);
		await type(target, "ab");
		target.handleInput(KEYS.left);
		await settle();
		expect(key.open).toBe(false);
		await type(target, "X");
		expect(target.getText()).toBe("aXb");

		target.setText("");
		target.handleInput(KEYS.left);
		await settle();
		expect(key.open).toBe(true);
		expect(menu(target)).toMatch(/→ ● #6/u);
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/resume 6"]);
		expect(key.open).toBe(false);
		expect(target.getText()).toBe("");
	});

	it("closes on Esc, leaving the editor empty", async () => {
		const { editor: target, key } = dialogue(6);
		target.handleInput(KEYS.left);
		await settle();
		expect(key.open).toBe(true);
		target.handleInput(KEYS.escape);
		await settle();
		expect(key.open).toBe(false);
		expect(target.getText()).toBe("");
		expect(target.isShowingAutocomplete()).toBe(false);
	});

	it("doesn't open on Ctrl+R, with a draft or without", async () => {
		const { editor: target, key } = dialogue(6);
		target.handleInput(KEYS.ctrlR);
		await settle();
		expect(key.open).toBe(false);
		expect(target.isShowingAutocomplete()).toBe(false);
		await type(target, "half a thought");
		target.handleInput(KEYS.ctrlR);
		await settle();
		expect(key.open).toBe(false);
		expect(target.getText()).toBe("half a thought");
	});
});

describe("the editor's history", () => {
	it("holds the conversation's messages, newest first under Up, and only that conversation's", () => {
		const { editor: target } = editor();
		fillHistory(target, [{ text: "old one" }, { text: "newer one" }]);
		target.handleInput(KEYS.up);
		expect(target.getText()).toBe("newer one");
		target.handleInput(KEYS.up);
		expect(target.getText()).toBe("old one");

		target.setText("");
		fillHistory(target, [{ text: "another conversation" }]);
		target.handleInput(KEYS.up);
		target.handleInput(KEYS.up);
		expect(target.getText()).toBe("another conversation");
	});
});

describe("conversations known by their names alone, as Roam's are", () => {
	const names: ConversationSummary[] = [
		{ id: 1 as never, number: 1, cwd: "/work", name: "Heron work", busy: false, state: "waiting" },
		{ id: 2 as never, number: 2, cwd: "/elsewhere", name: "Heron work, again", busy: false },
		{ id: 3 as never, number: 3, cwd: "/work", busy: false },
	];
	const backend = {
		numbered: false,
		without: new Set(["fork", "tree"]),
		descriptions: { done: "Archive this session" },
	};

	it("show no number, and aren't found by one, though the pick sends it", async () => {
		const { editor: target, sent } = editor({ ...source, backend, conversations: async () => names });
		await type(target, "/resume ");
		expect(menu(target)).toContain("◆ Heron work");
		expect(menu(target)).not.toContain("#");
		await type(target, "again");
		target.handleInput(KEYS.enter);
		await settle();
		expect(sent).toEqual(["/resume 2"]);
		await type(target, "/resume 2");
		expect(target.isShowingAutocomplete()).toBe(false);
	});

	it("have the commands their backend has, as it describes them", async () => {
		const { editor: target } = editor({ ...source, backend }, 20);
		await type(target, "/");
		expect(menu(target)).toContain("Archive this session");
		expect(menu(target)).not.toContain("fork");
		expect(menu(target)).not.toContain("tree");
	});

	it("are listed, and found by the words of a name: the whole of it first", () => {
		expect(listLines(names, true, false)).toEqual([
			"◆ Heron work  /work",
			"  Heron work, again  /elsewhere",
			"  (empty)  /work",
		]);
		const found = (words: string) => byName(names, words).map((each) => each.number);
		expect(found("heron WORK")).toEqual([1]);
		expect(found("work her")).toEqual([1, 2]);
		expect(found("osprey")).toEqual([]);
	});
});

describe("family", () => {
	it("lays out a conversation's forks from the root down, whichever is shown", () => {
		const expected = [
			[1, 0],
			[3, 1],
			[5, 2],
		];
		for (const shown of [1, 3, 5]) {
			expect(family(CONVERSATIONS, shown).map(({ summary, depth }) => [summary.number, depth])).toEqual(expected);
		}
		expect(family(CONVERSATIONS, 2).map(({ summary }) => summary.number)).toEqual([2]);
	});
});

describe("/tree's lines", () => {
	it("tells forks apart by their own first message, with how many they have and the newest", async () => {
		const { editor: target } = editor();
		await type(target, "/tree ");
		const shown = menu(target);
		expect(shown).toMatch(/#1\s+the first/u);
		expect(shown).toMatch(/└ #3\s+→ a different second · current · 2 messages · latest: and a/u);
		expect(shown).toMatch(/└ #5\s+→ a fresh start/u);
	});
});
