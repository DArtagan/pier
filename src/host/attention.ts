// What the terminal client tells the terminal, and tmux, of the conversation it shows: its
// state and name in the pane's title, a bell when a run ends while nobody looks, and in
// tmux, the pane option `@pier-conversation`, by which dotfiles' window names know a pier
// pane. And what it learns from the terminal: whether its pane has focus (focus events),
// for read marks and the bell.
import { execFile } from "node:child_process";
import type { TranscriptView } from "@earendil-works/pi-durable";
import type { Terminal } from "@earendil-works/pi-tui";
import {
	answeredAt,
	type ConversationMarks,
	type ConversationState,
	newestUserEntry,
	STATE_MARKS,
	standingDone,
	stateOf,
} from "../layer/conversation.ts";

/** Focus reporting (`\e[?1004h`): the terminal sends `\e[I` when the pane gains focus, `\e[O` when it loses it. */
const FOCUS_ON = "\x1b[?1004h";
const FOCUS_OFF = "\x1b[?1004l";
const FOCUS_IN = "\x1b[I";
const FOCUS_OUT = "\x1b[O";

/**
 * Whether the client's pane has focus, from the terminal's focus events. Until the first
 * one it's unknown, and a terminal that sends none leaves it so: then the client counts
 * as looked at whenever it shows something, and rings no bell.
 */
export class Focus {
	#focused: boolean | undefined;
	readonly #listeners = new Set<(focused: boolean) => void>();

	get focused(): boolean | undefined {
		return this.#focused;
	}

	/** Whether `data` is a focus event; it's taken in if so. */
	see(data: string): boolean {
		if (data !== FOCUS_IN && data !== FOCUS_OUT) return false;
		this.#focused = data === FOCUS_IN;
		for (const listener of this.#listeners) listener(this.#focused);
		return true;
	}

	onChange(listener: (focused: boolean) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}
}

/**
 * Follow `terminal`'s focus events in `focus`, before the TUI reads its input. pi-tui's
 * fullscreen mode turns focus reporting on itself, and takes the events in its own first
 * input listener, so they never reach a later one: this sees them first and passes them on.
 * The regular mode doesn't ask for them, so this does, and keeps them from the editor.
 */
export function followFocus(terminal: Terminal, focus: Focus, options: { askForThem: boolean }): void {
	const start = terminal.start.bind(terminal);
	const stop = terminal.stop.bind(terminal);
	terminal.start = (onInput, onResize) => {
		start((data) => {
			if (focus.see(data) && options.askForThem) return;
			onInput(data);
		}, onResize);
		if (options.askForThem) terminal.write(FOCUS_ON);
	};
	terminal.stop = () => {
		if (options.askForThem) terminal.write(FOCUS_OFF);
		stop();
	};
}

/** What the client knows of the conversation it shows, for its state. */
export interface Shown {
	view: TranscriptView | undefined;
	marks: ConversationMarks;
	busy: boolean;
	blocked: boolean;
}

/**
 * The state of the conversation shown, as the daemon works it out, from what the client
 * holds: a message sent since it was marked done shows at once, before any listing.
 */
export function shownState(shown: Shown): ConversationState | undefined {
	const entries = (shown.view?.items ?? []).flatMap((item) => (item.kind === "entry" ? [item.entry] : []));
	return stateOf({
		blocked: shown.blocked,
		working: shown.busy,
		answeredAt: answeredAt(entries),
		readAt: shown.marks.readAt,
		done: standingDone(shown.marks, newestUserEntry(entries)) !== undefined,
	});
}

/** The newest answer `view` shows, by its timestamp; 0 when it shows none, which still marks it read. */
export function newestShown(view: TranscriptView): number {
	return answeredAt(view.items.flatMap((item) => (item.kind === "entry" ? [item.entry] : []))) ?? 0;
}

/**
 * The read mark to send for what's shown, as p4's transcript marks: the newest answer it
 * shows, while the pane has focus (or the terminal doesn't say) and the transcript is at
 * its end. None when there's nothing new: the mark is at it, or it was sent already.
 */
export function readToSend(shown: {
	view: TranscriptView;
	focused: boolean | undefined;
	atEnd: boolean;
	readAt: number | undefined;
	sent: number | undefined;
}): number | undefined {
	if (shown.focused === false || !shown.atEnd) return undefined;
	const newest = newestShown(shown.view);
	if ((shown.readAt ?? -1) >= newest || (shown.sent ?? -1) >= newest) return undefined;
	return newest;
}

/**
 * The pane's title: `#24 Re-encode the Robin Hood discs ◆`, the mark only when it has a
 * state. A `null` number is that of a conversation known by its name alone.
 */
export function paneTitle(
	number: number | undefined | null,
	name: string | undefined,
	state: ConversationState | undefined,
) {
	const named = name === undefined || name === "" ? [] : [name];
	const parts = number === null ? [...named] : [`#${number ?? "?"}`, ...named];
	if (parts.length === 0) parts.push("new session");
	if (state !== undefined) parts.push(STATE_MARKS[state]);
	return parts.join(" ");
}

/**
 * Whether a change of the conversation's state, from `before` to `after`, is one to ring
 * for: a run ended, or the conversation became blocked.
 */
export function ringsFor(before: ConversationState | undefined, after: ConversationState | undefined): boolean {
	if (before === after) return false;
	return before === "working" || after === "blocked";
}

/** The terminal's bell. */
export const BELL = "\x07";

/**
 * Set the tmux pane option `@pier-conversation` to `conversation` (its number, or `roam`), or unset it, when the client
 * runs in tmux: dotfiles' `automatic-rename-format` names a window after a pier pane's
 * title only where it's set. Outside tmux, nothing. Fails quietly: a window's name is a nicety.
 */
export function tellTmux(
	conversation: number | string | undefined,
	env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
	const pane = env.TMUX_PANE;
	if (env.TMUX === undefined || env.TMUX === "" || pane === undefined || pane === "") return Promise.resolve();
	const args =
		conversation === undefined
			? ["set-option", "-p", "-u", "-t", pane, "@pier-conversation"]
			: ["set-option", "-p", "-t", pane, "@pier-conversation", String(conversation)];
	return new Promise((resolve) => {
		execFile("tmux", args, { timeout: 2000 }, () => resolve());
	});
}
