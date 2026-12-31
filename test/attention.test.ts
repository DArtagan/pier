// What the terminal client tells the terminal and tmux (src/host/attention.ts): focus
// events, the pane's title, the bell, and the pane option dotfiles' window names read.
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EntryId, TranscriptView } from "@earendil-works/pi-durable";
import type { Terminal } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import {
	Focus,
	followFocus,
	newestShown,
	paneTitle,
	readToSend,
	ringsFor,
	shownState,
	tellTmux,
} from "../src/host/attention.ts";

/** A terminal that records what's written, and lets a test type into it. */
function fakeTerminal() {
	const written: string[] = [];
	let input: ((data: string) => void) | undefined;
	const terminal = {
		start(onInput: (data: string) => void) {
			input = onInput;
		},
		stop() {},
		write(data: string) {
			written.push(data);
		},
	} as unknown as Terminal;
	return { terminal, written, type: (data: string) => input?.(data) };
}

describe("focus", () => {
	it("is unknown until the terminal says, then follows its focus events, which the TUI still gets", () => {
		const { terminal, type } = fakeTerminal();
		const focus = new Focus();
		followFocus(terminal, focus, { askForThem: false });
		const passed: string[] = [];
		terminal.start(
			(data) => passed.push(data),
			() => {},
		);
		expect(focus.focused).toBeUndefined();
		type("\x1b[O");
		expect(focus.focused).toBe(false);
		type("\x1b[I");
		expect(focus.focused).toBe(true);
		type("a");
		// pi-tui's fullscreen mode asks for them itself, and takes them in.
		expect(passed).toEqual(["\x1b[O", "\x1b[I", "a"]);
	});

	it("is asked for where pi-tui doesn't, and kept from the editor there", () => {
		const { terminal, written, type } = fakeTerminal();
		const focus = new Focus();
		followFocus(terminal, focus, { askForThem: true });
		const passed: string[] = [];
		terminal.start(
			(data) => passed.push(data),
			() => {},
		);
		expect(written).toEqual(["\x1b[?1004h"]);
		type("\x1b[O");
		type("b");
		expect(passed).toEqual(["b"]);
		terminal.stop();
		expect(written).toEqual(["\x1b[?1004h", "\x1b[?1004l"]);
	});
});

const answer = (id: number, timestamp: number) => ({
	kind: "entry" as const,
	entry: {
		id: id as EntryId,
		conversationId: 1 as never,
		kind: "pi.assistant",
		model: [{ role: "assistant", content: [], timestamp } as never],
	},
});
const userMessage = (id: number) => ({
	kind: "entry" as const,
	entry: {
		id: id as EntryId,
		conversationId: 1 as never,
		kind: "pi.user",
		model: [{ role: "user", content: "hi", timestamp: 0 } as never],
	},
});
const viewOf = (...items: unknown[]) => ({ items, docs: {} }) as unknown as TranscriptView;

describe("the conversation shown", () => {
	it("is waiting with an answer newer than its read mark, and read once that answer is shown", () => {
		const view = viewOf(userMessage(1), answer(2, 5000));
		expect(newestShown(view)).toBe(5000);
		expect(newestShown(viewOf(userMessage(1)))).toBe(0);
		const shown = { view, busy: false, blocked: false };
		expect(shownState({ ...shown, marks: { readAt: 4000 } })).toBe("waiting");
		expect(shownState({ ...shown, marks: { readAt: 5000 } })).toBeUndefined();
		expect(shownState({ ...shown, marks: {} })).toBeUndefined();
	});

	it("is marked read by a client with focus at the transcript's end, and not by one without", () => {
		const view = viewOf(userMessage(1), answer(2, 5000));
		const shown = { view, focused: true, atEnd: true, readAt: 4000, sent: undefined };
		expect(readToSend(shown)).toBe(5000);
		// A terminal that sends no focus events: shown is read.
		expect(readToSend({ ...shown, focused: undefined })).toBe(5000);
		expect(readToSend({ ...shown, focused: false })).toBeUndefined();
		expect(readToSend({ ...shown, atEnd: false })).toBeUndefined();
		// Nothing new: the mark is there, or on its way.
		expect(readToSend({ ...shown, readAt: 5000 })).toBeUndefined();
		expect(readToSend({ ...shown, sent: 5000 })).toBeUndefined();
		// Shown before any answer: marked, so it's waiting once one comes.
		expect(readToSend({ ...shown, view: viewOf(userMessage(1)), readAt: undefined })).toBe(0);
	});

	it("isn't done once a message is sent after the mark, before the daemon says so", () => {
		const done = { done: { by: "user" as const, at: 2 as EntryId } };
		expect(shownState({ view: viewOf(userMessage(1), answer(2, 1)), busy: false, blocked: false, marks: done })).toBe(
			"done",
		);
		expect(
			shownState({
				view: viewOf(userMessage(1), answer(2, 1), userMessage(3)),
				busy: true,
				blocked: false,
				marks: done,
			}),
		).toBe("working");
		expect(
			shownState({
				view: viewOf(userMessage(1), answer(2, 1), userMessage(3), answer(4, 2)),
				busy: false,
				blocked: false,
				marks: { ...done, readAt: 2 },
			}),
		).toBeUndefined();
	});
});

describe("the pane's title", () => {
	it("is the number, the name and the state's mark", () => {
		expect(paneTitle(24, "Re-encode the Robin Hood discs", "waiting")).toBe("#24 Re-encode the Robin Hood discs ◆");
		expect(paneTitle(3, undefined, undefined)).toBe("#3");
		expect(paneTitle(3, "Named", "done")).toBe("#3 Named ✓");
	});

	it("has no number for a conversation known by its name", () => {
		expect(paneTitle(null, "Named", "working")).toBe("Named ●");
		expect(paneTitle(null, undefined, undefined)).toBe("new session");
	});
});

describe("the bell", () => {
	it("rings when a run ends, or the conversation blocks, and not otherwise", () => {
		expect(ringsFor("working", undefined)).toBe(true);
		expect(ringsFor("working", "waiting")).toBe(true);
		expect(ringsFor("working", "done")).toBe(true);
		expect(ringsFor(undefined, "blocked")).toBe(true);
		expect(ringsFor(undefined, "working")).toBe(false);
		expect(ringsFor("waiting", undefined)).toBe(false);
		expect(ringsFor("working", "working")).toBe(false);
	});
});

describe("tmux", () => {
	/** A `tmux` on the PATH that records its arguments. */
	async function withFakeTmux(run: (env: NodeJS.ProcessEnv, calls: () => Promise<string>) => Promise<void>) {
		const dir = await mkdtemp(join(tmpdir(), "pier-tmux-"));
		const log = join(dir, "calls");
		await writeFile(join(dir, "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\n`);
		await chmod(join(dir, "tmux"), 0o755);
		const path = `${dir}:${process.env.PATH ?? ""}`;
		const original = process.env.PATH;
		process.env.PATH = path;
		try {
			await run({ TMUX: "/tmp/tmux-1000/default,1,0", TMUX_PANE: "%7" }, () => readFile(log, "utf8").catch(() => ""));
		} finally {
			process.env.PATH = original;
			await rm(dir, { recursive: true, force: true });
		}
	}

	it("sets the pane's @pier-conversation, and unsets it", async () => {
		await withFakeTmux(async (env, calls) => {
			await tellTmux(24, env);
			await tellTmux(undefined, env);
			expect(await calls()).toBe(
				"set-option -p -t %7 @pier-conversation 24\nset-option -p -u -t %7 @pier-conversation\n",
			);
		});
	});

	it("does nothing outside tmux", async () => {
		await withFakeTmux(async (_env, calls) => {
			await tellTmux(24, { TMUX_PANE: "%7" });
			await tellTmux(24, {});
			expect(await calls()).toBe("");
		});
	});
});
