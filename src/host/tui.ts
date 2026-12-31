// The terminal client: a transcript (with the client's own notices in it), an editor and a footer, attached to one
// conversation in the daemon. Deliberately thin; see docs/history.md, "The thin slice".
// Fullscreen by default, on the alternate screen, as pi is; `--tui-mode regular` keeps the
// terminal's own scrollback, as pi's flag does.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage, Message, ModelThinkingLevel, ToolResultMessage } from "@earendil-works/pi-ai";
import {
	AssistantMessageComponent,
	CompactionSummaryMessageComponent,
	CustomEditor,
	calculateContextTokens,
	copyToClipboard,
	getMarkdownTheme,
	getSelectListTheme,
	initTheme,
	SettingsManager,
	UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import type {
	AgentState,
	EntryId,
	EntryRecord,
	InboxState,
	LiveState,
	TranscriptView,
} from "@earendil-works/pi-durable";
import {
	type Component,
	Container,
	getKeybindings,
	type MarkdownTheme,
	matchesKey,
	ProcessTerminal,
	ScrollView,
	Spacer,
	type Terminal,
	Text,
	TuiAltScreen,
	TuiMainScreen,
	VStack,
} from "@earendil-works/pi-tui";
import { ConversationDone, ConversationName, type ConversationState } from "../layer/conversation.ts";
import { BELL, Focus, followFocus, paneTitle, readToSend, ringsFor, shownState, tellTmux } from "./attention.ts";
import { AttachedConversation } from "./client.ts";
import { color, editorBorder } from "./colors.ts";
import {
	asPicker,
	commandCompletions,
	DialogueCounter,
	dialogueTheme,
	highlightWhenOpen,
	openArguments,
	ResumeKey,
} from "./commands.ts";
import { type Backend, type Connection, Refused, whenUp } from "./connection.ts";
import { Footer, footerState } from "./footer.ts";
import { type AttachTarget, type BlockedTask, DAEMON_CLOSING, type ModelSummary } from "./protocol.ts";
import { type Run, runEndingAt, runLine } from "./run-line.ts";
import { startTheme } from "./theme.ts";
import {
	FOLLOW_UP,
	installKeybindings,
	isDequeueKey,
	isExpandKey,
	isSuspendKey,
	isThinkingKey,
	shownResult,
	ToolCalls,
} from "./tool-calls.ts";
import { WorkingLine } from "./working.ts";

const sgr = (open: number, close: number) => (text: string) => `\x1b[${open}m${text}\x1b[${close}m`;
const dim = sgr(2, 22);
const bold = sgr(1, 22);
const red = sgr(31, 39);
const yellow = sgr(33, 39);

const help = (roam: boolean) =>
	[
		"Enter sends; while Claude works, it steers. Alt+Enter queues a follow-up instead.",
		"Esc stops the run. Alt+Up takes queued messages back into the editor. Ctrl+C clears the editor.",
		"Ctrl+O expands tools' output and summaries; Ctrl+T shows or hides thinking.",
		roam
			? "/ lists the commands; /model, /thinking and /resume open a menu to pick from (↑↓, Enter)."
			: "/ lists the commands; /model, /thinking, /resume, /fork and /tree open a menu to pick from (↑↓, Enter).",
		"← on an empty editor opens /resume on the last conversation shown here that isn't done: Enter goes back, typing",
		"  filters, Esc closes it. ◆ waiting for you, ● working, ⚠ blocked, ✓ done.",
		roam
			? "/done archives the session: /resume keeps it, last, and opening it brings it back. /name <name> names it."
			: "/done files the conversation away until a message is sent in it; /name <name> names it (/name alone lets the model).",
		"/new  /earlier  /compact [instructions]",
		"/quit (or /exit), or Ctrl+C on an empty editor, leaves; a run goes on without you, and Esc is what stops it.",
		"Ctrl+Z suspends pier to the shell, as job control does; `fg` brings it back. A run goes on meanwhile.",
		"Fullscreen: PageUp/PageDown scroll, Ctrl+Home/Ctrl+End go to the top/bottom, Ctrl+Up/Ctrl+Down jump",
		"between your messages, Ctrl+Shift+F searches, and a mouse selection is copied. `pier --tui-mode regular`",
		"keeps the terminal's own scrollback instead.",
	].join("\n");

/** Every thinking level pi-ai has; the daemon clamps one to what the model supports. */
const THINKING_LEVELS: readonly ModelThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** pi's `tuiMode`: the alternate screen, with its own scrolling and search, or the terminal's own scrollback. */
export type TuiMode = "fullscreen" | "regular";

/**
 * Take pi's `--tui-mode <fullscreen | regular>` out of `args`, as pi parses it. Returns
 * the mode (fullscreen if absent) and the rest of the arguments, or an error.
 */
export function takeTuiMode(args: readonly string[]): { mode: TuiMode; rest: string[] } | { error: string } {
	let mode: TuiMode = "fullscreen";
	const rest: string[] = [];
	for (let index = 0; index < args.length; index++) {
		if (args[index] !== "--tui-mode") {
			rest.push(args[index] as string);
			continue;
		}
		const value = args[++index];
		if (value !== "fullscreen" && value !== "regular") return { error: "--tui-mode requires regular or fullscreen" };
		mode = value;
	}
	return { mode, rest };
}

export interface TuiOptions {
	mode: TuiMode;
	/**
	 * pi's own settings, read only: `theme`, and `hideThinkingBlock` (start with thinking
	 * hidden; Ctrl+T toggles it). Without them, pi's defaults.
	 */
	settings?: SettingsManager;
	/** What holds the conversations: pier's daemon, or Roam. */
	backend: Backend;
	target: AttachTarget;
	/** Open the resume dialogue at the start. */
	resume?: boolean;
	cwd: string;
}

/** Run the client until the user leaves; resolves with the exit code. */
export async function runTui(options: TuiOptions): Promise<number> {
	// Replaced when the connection drops and comes back (`reconnect`, below).
	const { backend } = options;
	let client: Connection = await backend.connect();
	const conversation = new AttachedConversation(client);
	/** The conversation's number as people see it: none (`null`) where they know it by its name alone. */
	const shownNumber = () => (backend.numbered ? conversation.number : null);
	// Aborted when the user leaves, which stops reconnecting.
	const left = new AbortController();
	initTheme();
	installKeybindings();
	const markdownTheme = getMarkdownTheme();

	const terminal = new ProcessTerminal();
	// Whether the pane has focus: what's shown there is read only while it does.
	const focus = new Focus();
	followFocus(terminal, focus, { askForThem: options.mode !== "fullscreen" });
	// pi's `showHardwareCursor` (or `PI_HARDWARE_CURSOR=1`): the terminal's own cursor in the
	// editor rather than a drawn one, so the terminal shows it hollow, or not at all, when
	// it isn't focused, as it does in pi. Will's is on.
	const hardwareCursor = options.settings?.getShowHardwareCursor() ?? false;
	const tui =
		options.mode === "fullscreen" ? fullscreen(terminal, hardwareCursor) : new TuiMainScreen(terminal, hardwareCursor);
	const transcript = new Container();
	// A blank line between the transcript and what's under it, as pi leaves one.
	const gap = new Spacer(1);
	const footer = new Footer(process.env.HOME);
	// The resume dialogue's counter, which counts the conversations not done by themselves.
	const counter = new DialogueCounter();
	// The context window of the conversation's model, from the daemon, for the footer's gauge.
	let contextWindow: { model: string; tokens: number | undefined } | undefined;
	const editor = new CustomEditor(
		tui,
		{ borderColor: editorBorder(undefined), selectList: dialogueTheme(getSelectListTheme(), counter, () => editor) },
		// pi's app keymap class isn't exported; pi-tui's (with pier's additions,
		// `installKeybindings`) answers the same `matches` the editor asks.
		getKeybindings() as ConstructorParameters<typeof CustomEditor>[2],
		{
			embedWorkingStatus: true,
			autocompleteMaxVisible: options.settings?.getAutocompleteMaxVisible() ?? 5,
		},
	);
	asPicker(editor);
	// After `asPicker`, so a pick is made before the dialogue counts as closed.
	const resumeKey = new ResumeKey(editor);
	const working = new WorkingLine(tui, editor);
	const components = [transcript, gap, editor, footer];
	for (const component of components) tui.addChild(component);
	if (tui instanceof TuiAltScreen) tui.setLayoutRoot(chatLayout(transcript, [gap], editor, [footer]));
	tui.setFocus(editor);

	const rendered = new Map<EntryId, Component>();
	const style = new TranscriptStyle(markdownTheme, new ToolCalls(tui, options.cwd), {
		hideThinking: options.settings?.getHideThinkingBlock() ?? false,
	});
	let view: TranscriptView | undefined;
	let leaving: ((code: number) => void) | undefined;
	// The client's own lines, in the transcript of the conversation shown (`Notice`).
	const notices: Notice[] = [];
	/** Whether the last notice is a status, which the next status replaces if nothing came between, as in pi. */
	let lastIsStatus = false;

	/**
	 * A line in the transcript, after its newest message, which scrolls away with it. A
	 * `status` (dim, passing news) replaces the status just before it, if nothing came
	 * between, as pi's `showStatus` does: `/compact` twice shows one line, not two.
	 */
	const notify = (line: string, kind: "status" | "other" = "other") => {
		const entries = view?.items.flatMap((item) => (item.kind === "entry" ? [item.entry.id] : [])) ?? [];
		const after = entries.at(-1);
		const notice: Notice = { after, component: new Text(line, 1, 1) };
		const last = notices.at(-1);
		if (kind === "status" && lastIsStatus && last?.after === after) notices[notices.length - 1] = notice;
		else notices.push(notice);
		lastIsStatus = kind === "status";
		render();
	};
	const status = (line: string) => notify(dim(line), "status");
	const live = () => (view?.docs["pi.live"] ?? {}) as LiveState;
	const busy = () => live().run !== undefined;
	/** Whether Durable can't run one of the conversation's tasks, so nothing goes on until it's ended. */
	// A blocked background task doesn't hold the conversation, and Esc doesn't reach it: it's
	// told in the transcript, not the border.
	const stuck = () => conversation.blocked.some((task) => !task.background);
	/** The blocked tasks the transcript has already said, so each is said once. */
	const toldBlocked = new Set<number>();
	const errorText = (error: unknown) => String(error instanceof Error ? error.message : error);

	/** The model's context window, asked of the daemon once per model; undefined until it answers. */
	const windowOf = (shown: TranscriptView): number | undefined => {
		const model = (shown.docs["pi.agent"] as AgentState | undefined)?.model;
		if (model === undefined) return undefined;
		const key = `${model.provider}/${model.modelId}`;
		if (contextWindow?.model !== key && client.connected) {
			contextWindow = { model: key, tokens: undefined };
			void client
				.request("model", { provider: model.provider, modelId: model.modelId })
				.then((result) => {
					if (contextWindow?.model === key) contextWindow = { model: key, tokens: result.contextWindow };
					render();
				})
				.catch(() => {
					// Asked again with the next view.
					if (contextWindow?.model === key) contextWindow = undefined;
				});
		}
		return contextWindow?.tokens;
	};
	const render = () => {
		if (view === undefined) {
			// Before the first view (the daemon refused to attach): the notices by themselves.
			transcript.clear();
			for (const notice of notices) transcript.addChild(notice.component);
			tui.requestRender();
			return;
		}
		fillTranscript(transcript, view, rendered, style, notices);
		editor.borderColor = editorBorder((view.docs["pi.agent"] as AgentState | undefined)?.thinkingLevel);
		working.update(
			client.connected
				? stuck()
					? { kind: "blocked", message: blockedLine(conversation.blocked.filter((task) => !task.background)) }
					: { kind: busy() ? "working" : "idle" }
				: { kind: "idle" },
		);
		const state = shownState({ view, marks: conversation.marks, busy: busy(), blocked: stuck() });
		footer.update(footerState(view, windowOf(view)), statusText(shownNumber(), shownName(), state, client.connected));
		tell(state);
		markRead();
		tui.requestRender();
	};

	/** What the conversation is called: its name, else its first message, as far as the client knows it. */
	const shownName = (): string | undefined => {
		const named = conversation.marks.name ?? conversation.title;
		if (named !== undefined) return named;
		// A new conversation's first message, once sent: its view reaches back to the start.
		if (view === undefined || view.items.some((item) => item.kind === "earlier")) return undefined;
		const first = userMessages()[0]?.text;
		return first === undefined ? undefined : first.replace(/\s+/gu, " ").trim().slice(0, 80);
	};
	/** The state the pane's title and the bell last told, and the title. */
	let told: { conversation: number | undefined; state: ConversationState | undefined; title: string } | undefined;
	/** Tell the pane's title, and ring when a run ends or blocks while the pane has no focus. */
	const tell = (state: ConversationState | undefined) => {
		const shownTitle = paneTitle(shownNumber(), shownName(), state);
		const same = told?.conversation === conversation.number;
		if (same && focus.focused === false && ringsFor(told?.state, state)) terminal.write(BELL);
		if (told?.title !== shownTitle) terminal.setTitle(shownTitle);
		told = { conversation: conversation.number, state, title: shownTitle };
	};
	/** The read mark last sent, so each is sent once. */
	let sentRead: { conversation: number | undefined; answeredAt: number } | undefined;
	/**
	 * Mark what's shown read, as p4's transcript does: its newest answer, while the pane has
	 * focus (or the terminal doesn't say) and, fullscreen, the transcript is at its end.
	 */
	const markRead = () => {
		if (view === undefined || !client.connected || conversation.number === undefined) return;
		const shown = readToSend({
			view,
			focused: focus.focused,
			atEnd: !(tui instanceof TuiAltScreen) || tui.isFollowingOutput,
			readAt: conversation.marks.readAt,
			sent: sentRead?.conversation === conversation.number ? sentRead.answeredAt : undefined,
		});
		if (shown === undefined) return;
		sentRead = { conversation: conversation.number, answeredAt: shown };
		void client.request("read", { answeredAt: shown }).catch(() => {
			// Sent again with the next view.
			sentRead = undefined;
		});
	};
	focus.onChange((focused) => {
		if (focused) markRead();
	});
	// A gap opens when the daemon's window moved on without this client (a long outage, or a
	// client too slow for it): load what's missing at once. A fill the connection cut short
	// starts again with the view reconnecting brings.
	let filling = false;
	const fillGaps = () => {
		if (filling || !client.connected || !view?.items.some((item) => item.kind === "gap")) return;
		filling = true;
		void conversation
			.fillGaps(BACKGROUND_CONTEXT)
			.catch((error: unknown) => {
				if (client.connected) notify(red(`can't load the missed messages: ${errorText(error)}`));
			})
			.finally(() => {
				filling = false;
			});
	};
	/** Say newly blocked tasks once in the transcript, with why and what to do; the border says it while it lasts. */
	const tellBlocked = () => {
		const fresh = conversation.blocked.filter((task) => !toldBlocked.has(task.id));
		for (const task of fresh) toldBlocked.add(task.id);
		if (fresh.length > 0) notify(yellow(blockedNotice(fresh)));
	};
	/** The conversation whose entries `rendered` holds. */
	let renderedOf = conversation.id;
	conversation.subscribe((next) => {
		// Entry ids are a conversation's own in Roam, where each has a store: until `attach` is done
		// and clears these, another conversation's 8 would be drawn in place of this one's.
		if (conversation.id !== renderedOf) {
			renderedOf = conversation.id;
			rendered.clear();
			style.clear();
			notices.length = 0;
		}
		view = next;
		tellBlocked();
		render();
		fillGaps();
	});

	const attach = async (target: AttachTarget) => {
		const before = conversation.id;
		const beforeNumber = conversation.number;
		// Cleared only once it worked, so a failed /resume leaves the transcript as it was.
		const { created, note } = await conversation.attach(target, options.cwd);
		if (conversation.id !== before) {
			// The dialogue opens on the latest of these that isn't done, so the key then Enter goes back.
			if (beforeNumber !== undefined)
				paneHistory = [beforeNumber, ...paneHistory.filter((each) => each !== beforeNumber)].slice(0, 20);
			void tellTmux(backend.numbered ? conversation.number : "roam");
			rendered.clear();
			style.clear();
			toldBlocked.clear();
			// Each conversation's transcript has its own notices; the last one's go with it.
			notices.length = 0;
			lastIsStatus = false;
			// The daemon sends the view before its reply, so `view` is this conversation's now.
			fillHistory(editor, userMessages());
			// The footer says which conversation; a new one, or a fork, says so at the top of
			// its transcript, which scrolls away as it grows.
			const forked = forkedFrom === undefined ? "" : `, forked from #${forkedFrom}`;
			if (created || forkedFrom !== undefined) {
				notices.push({
					after: undefined,
					component: new Text(dim(note ?? `new conversation #${conversation.number}${forked}`), 1, 0),
				});
			}
			// The daemon says what's blocked before its reply, so before the clearing above.
			tellBlocked();
		}
		forkedFrom = undefined;
		if (note !== undefined && !created) status(note);
		// The view can arrive before the reply that carries the number.
		render();
	};
	/** The conversation the next attach was forked from, for its first line. */
	let forkedFrom: number | undefined;
	/** The conversations this pane showed before the one it shows, the latest first: the dialogue opens on one (`backTo`). */
	let paneHistory: number[] = [];

	const submit = async (text: string, whenBusy: "steer" | "followUp") => {
		if (!client.connected) {
			// Keep it for when the daemon is back, unless something else was typed since.
			if (editor.getText() === "") editor.setText(text);
			notify(yellow(`not connected to ${backend.name} yet; send it again once it's back`));
			return;
		}
		try {
			await client.request("submit", { text, whenBusy });
		} catch (error) {
			// It wasn't taken: back to the editor, unless something else was typed since.
			if (editor.getText() === "") editor.setText(text);
			notify(red(errorText(error)));
		}
	};

	/**
	 * The connection dropped (the daemon restarted), or the daemon stopped sending the view:
	 * connect again and resume the transcript where it left off. Gives up only when the
	 * daemon refuses, as one of another protocol version does after an upgrade.
	 */
	let recovering = false;
	const recover = (why: string) => {
		if (left.signal.aborted || recovering) return;
		recovering = true;
		void (async () => {
			notify(yellow(`${why}; reconnecting… Ctrl+C leaves`));
			render();
			for (;;) {
				// biome-ignore lint/performance/noAwaitInLoops: a retry, each try after the last
				const next = client.connected ? client : await whenUp(() => backend.connect(), { signal: left.signal });
				try {
					await conversation.reattach(next, options.cwd);
					client = next;
					break;
				} catch (error) {
					// The daemon refused it (the conversation is gone): reconnecting won't help.
					if (error instanceof Refused) throw error;
					// Dropped again mid-attach, as when the daemon was still closing.
					next.close();
				}
			}
			watchConnection(client);
			status(backend.numbered ? `reconnected to #${conversation.number}` : "reconnected");
			render();
			// The view can arrive before `client` is the new connection, which `fillGaps` waits for.
			fillGaps();
		})()
			.catch((error: unknown) => {
				if (left.signal.aborted) return;
				notify(red(`can't reconnect: ${errorText(error)}`));
				leaving?.(1);
			})
			.finally(() => {
				recovering = false;
			});
	};
	const watchConnection = (watched: Connection) => {
		void watched.closed.then(() => {
			if (watched === client) recover(`lost ${backend.name}`);
		});
		watched.onEvent((event) => {
			if (watched === client && event.event === "notice") notify(yellow(event.text));
			// "the daemon is closing" is followed by the connection closing, which `closed` sees.
			if (watched === client && event.event === "ended" && event.reason !== DAEMON_CLOSING) {
				recover(`the view stopped (${event.reason})`);
			}
		});
	};

	/** The models the daemon can run, asked once per connection. */
	let modelList:
		| { client: Connection; conversation: number | undefined; models: Promise<readonly ModelSummary[]> }
		| undefined;
	const models = (): Promise<readonly ModelSummary[]> => {
		// Roam's are a session's own: a provider may be given in one project alone.
		const of = backend.numbered ? undefined : conversation.number;
		if (modelList?.client !== client || modelList.conversation !== of) {
			const asked = client.request("models", {}).then((result) => result.models);
			modelList = { client, conversation: of, models: asked };
			// Asked again next time, if it failed, or there were none yet.
			const forget = () => {
				if (modelList?.models === asked) modelList = undefined;
			};
			asked.then((found) => {
				if (found.length === 0) forget();
			}, forget);
		}
		return modelList.models;
	};
	const current = () => {
		const agent = view?.docs["pi.agent"] as AgentState | undefined;
		return {
			...(agent?.model === undefined ? {} : { model: agent.model }),
			...(agent?.thinkingLevel === undefined ? {} : { thinkingLevel: agent.thinkingLevel }),
			...(conversation.number === undefined ? {} : { number: conversation.number }),
			shown: paneHistory,
		};
	};
	/** The user messages loaded, oldest first, for /fork. */
	const userMessages = () =>
		(view?.items ?? []).flatMap((item) => {
			if (item.kind !== "entry" || item.entry.kind !== "pi.user") return [];
			const message = item.entry.model?.[0];
			if (message?.role !== "user") return [];
			const text = typeof message.content === "string" ? message.content : textParts(message.content);
			return text.trim() === "" ? [] : [{ id: item.entry.id, text }];
		});
	editor.setAutocompleteProvider(
		commandCompletions({
			models,
			current,
			conversations: async () => (await client.request("list", { limit: 200 })).conversations,
			userMessages,
			cwd: options.cwd,
			backend,
			highlight: highlightWhenOpen(editor, () => tui.requestRender()),
			counted: (notDone, total) => counter.counted(notDone, total),
		}),
	);

	const command = async (line: string) => {
		const [name, ...rest] = line.slice(1).split(/\s+/u);
		const argument = rest.join(" ").trim();
		if (name !== undefined && backend.without.has(name)) {
			notify(red(`${backend.name} has no /${name} yet`));
			return;
		}
		switch (name) {
			case "help":
				notify(dim(help(!backend.numbered)));
				return;
			case "new":
				await attach({ kind: "new" });
				return;
			case "done": {
				const { marked, archived } = await client.request("done", {});
				if (archived === true) {
					const gone = shownName() ?? "the session";
					const filed = `archived “${gone}”; opening it from /resume brings it back`;
					try {
						await attach({ kind: "new" });
						status(filed);
					} catch (error) {
						// None can be made here, as in a worktree since removed: another is for the user to pick.
						status(filed);
						notify(yellow(errorText(error)));
						resumeKey.openDialogue();
					}
					return;
				}
				status(marked ? "done: filed away, until a new message is sent" : "nothing to mark done: nothing was sent yet");
				return;
			}
			case "name": {
				const named = await client.request("name", argument === "" ? {} : { name: argument });
				status(
					named.name === undefined
						? "your name for it is cleared: the model may name it"
						: `named “${named.name}”${backend.numbered ? "; the model won't rename it" : ""}`,
				);
				return;
			}
			case "resume":
			case "tree": {
				if (argument === "") return pick(name);
				const number = /^#?(\d+)$/u.exec(argument)?.[1];
				if (number === undefined) {
					notify(red(backend.numbered ? `/${name} takes a conversation's number` : `/${name}: pick one from its menu`));
					return;
				}
				return attach({ kind: "number", number: Number(number) });
			}
			case "fork": {
				if (argument === "") return pick(name);
				const message = userMessages().find((each) => String(each.id) === argument);
				if (message === undefined) {
					notify(red("/fork takes one of your messages: pick it from the menu"));
					return;
				}
				const from = conversation.number;
				const { number } = await client.request("fork", { before: message.id });
				forkedFrom = from;
				await attach({ kind: "number", number });
				// As pi's /fork does: the message forked before, to edit and send again.
				if (editor.getText() === "") editor.setText(message.text);
				return;
			}
			case "model": {
				if (argument === "") return pick(name);
				const found = (await models()).find((model) => `${model.provider}/${model.id}` === argument);
				if (found === undefined) {
					notify(red(`no model ${argument}: pick one from the menu`));
					return;
				}
				const { thinkingLevel } = await client.request("configure", {
					model: { provider: found.provider, modelId: found.id },
				});
				const before = current().thinkingLevel;
				if (thinkingLevel !== undefined && before !== undefined && thinkingLevel !== before) {
					status(`${found.id} can't think at ${before}; thinking at ${thinkingLevel}`);
				}
				return;
			}
			case "earlier":
				await conversation.loadEarlier(BACKGROUND_CONTEXT);
				return;
			case "compact":
				await client.request("compact", argument === "" ? {} : { instructions: argument });
				status("compacting in the background");
				return;
			case "thinking": {
				if (argument === "") return pick(name);
				if (!THINKING_LEVELS.includes(argument as ModelThinkingLevel)) {
					notify(red(`no thinking level ${argument}: pick one from the menu`));
					return;
				}
				const { thinkingLevel } = await client.request("configure", {
					thinkingLevel: argument as ModelThinkingLevel,
				});
				if (thinkingLevel !== undefined && thinkingLevel !== argument) {
					status(`this model can't think at ${argument}; thinking at ${thinkingLevel}`);
				}
				return;
			}
			case "quit":
			case "exit":
				// Leaving never stops a run: Esc does that, one key for each. /exit is /quit's alias.
				leaving?.(0);
				return;
			default:
				notify(red(`unknown command /${name}; /help lists them`));
		}
	};

	/**
	 * Take back the queued messages into the editor, before what's typed there, as pi's
	 * Alt+Up does: to edit them and send them again.
	 */
	const dequeue = async () => {
		// Silent, either way: the editor filling up, or not, says what happened.
		takeBack((await client.request("dequeue", {})).texts);
	};
	/** Put messages back into the editor, before what's typed there. */
	const takeBack = (texts: readonly string[]) => {
		if (texts.length === 0) return;
		editor.setText([...texts, editor.getText()].filter((text) => text.trim() !== "").join("\n\n"));
		// The daemon's answer comes after the key's frame: draw what it brought now.
		tui.requestRender();
	};

	/** Open `/name`'s menu, for its argument to be picked. */
	const pick = (name: string) => {
		editor.setText(`/${name} `);
		openArguments(editor);
	};

	editor.onSubmit = (text) => {
		const trimmed = text.trim();
		if (trimmed === "") return;
		editor.addToHistory(trimmed);
		editor.setText("");
		const action = trimmed.startsWith("/") ? command(trimmed) : submit(trimmed, "steer");
		void action.catch((error: unknown) => notify(red(errorText(error))));
	};
	bindFollowUp(editor, (text) => {
		// `setText` doesn't redraw; without this the text stays until the next key.
		tui.requestRender();
		void submit(text, "followUp");
	});
	tui.addInputListener((data) => {
		if (isDequeueKey(data)) {
			void dequeue().catch((error: unknown) => notify(red(errorText(error))));
			return { consume: true };
		}
		if (isExpandKey(data)) {
			style.setExpanded(!style.expanded);
			tui.requestRender();
			return { consume: true };
		}
		if (isThinkingKey(data)) {
			style.setHideThinking(!style.hideThinking);
			tui.requestRender();
			return { consume: true };
		}
		if (isSuspendKey(data)) {
			suspendTui(tui);
			return { consume: true };
		}
		// In the dialogue ← opened, Esc closes it, rather than stopping the run.
		if (matchesKey(data, "escape") && (busy() || stuck()) && !resumeKey.open) {
			void client
				.request("abort", {})
				.then(({ texts }) => takeBack(texts ?? []))
				.catch(() => {});
			return { consume: true };
		}
		if (matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d")) {
			if (resumeKey.open) resumeKey.close();
			else if (editor.getText() === "") leaving?.(0);
			else {
				editor.setText("");
				tui.requestRender();
			}
			return { consume: true };
		}
		return;
	});

	const done = new Promise<number>((resolve) => {
		leaving = resolve;
	});
	// A SIGTSTP from outside (`kill -TSTP`) restores the terminal as Ctrl+Z does, as in pi.
	if (process.platform !== "win32") tui.setSuspendSignalHandler(() => suspendTui(tui));
	tui.start();
	// As pi does once its TUI has started: the terminal answers with its colors, which
	// pi's system theme is made from, within 100 ms.
	const stopTheme = await startTheme(tui, options.settings ?? SettingsManager.inMemory(), (message) =>
		notify(red(message)),
	);
	try {
		await attach(options.target);
		watchConnection(client);
		if (options.resume === true) resumeKey.openDialogue();
	} catch (error) {
		notify(red(errorText(error)));
		leaving?.(1);
	}
	const code = await done;
	left.abort();
	// The window goes back to tmux's own name once the shell's prompt redraws it.
	await tellTmux(undefined);
	// Stops the clocks of calls still running, and the spinner, which would keep the process alive.
	style.clear();
	working.update(false);
	stopTheme();
	tui.setSuspendSignalHandler(undefined);
	if (tui instanceof TuiAltScreen) leaveFullscreen(tui, components);
	else tui.stop();
	client.close();
	return code;
}

/**
 * Alt+Enter queues what's typed as a follow-up, as pi's editor runs it: with a menu open
 * it first takes the picked item, as Enter does, and a command it sends as Enter would.
 */
export function bindFollowUp(editor: CustomEditor, followUp: (text: string) => void): void {
	editor.onAction(FOLLOW_UP, () => {
		const text = editor.getText().trim();
		if (text === "") return;
		if (text.startsWith("/")) {
			editor.onSubmit?.(text);
			return;
		}
		editor.addToHistory(text);
		editor.setText("");
		followUp(text);
	});
}

/** What `suspendTui` needs of the process: its signals, and sending one. */
export type SuspendingProcess = Pick<NodeJS.Process, "on" | "once" | "removeListener" | "kill">;

/**
 * Suspend the client to the shell, as pi's `handleCtrlZ` does: give the terminal back,
 * stop the whole process group, and take the terminal again and redraw on `fg`
 * (SIGCONT). The raw terminal sends Ctrl+Z as a key, so the TTY doesn't do this itself.
 * The daemon, and a run in it, goes on meanwhile; the connection may drop, and comes back
 * as after any outage.
 */
export function suspendTui(
	tui: { start(): void; stop(): void; requestRender(force?: boolean): void },
	proc: SuspendingProcess = process,
): void {
	// With the terminal stopped, nothing may hold the event loop open, and Node would
	// exit on `fg` before SIGCONT is handled.
	const keepAlive = setInterval(() => {}, 2 ** 30);
	// A SIGINT sent to the stopped job (`kill -INT %1`) waits, and lands on `fg`, where it
	// would kill the client. A Ctrl+C at the shell meanwhile goes to the shell, not here.
	const ignoreInterrupt = () => {};
	proc.on("SIGINT", ignoreInterrupt);
	const resumed = () => {
		clearInterval(keepAlive);
		proc.removeListener("SIGINT", ignoreInterrupt);
	};
	// Continued by `bg` instead, `tui.start()` touches the terminal from the background,
	// and the TTY stops the process again (SIGTTOU) until `fg`, which carries on from there.
	const resume = () => {
		resumed();
		tui.start();
		tui.requestRender(true);
	};
	proc.once("SIGCONT", resume);
	try {
		tui.stop();
		// 0: the whole process group, as the TTY's own Ctrl+Z would stop it.
		proc.kill(0, "SIGTSTP");
	} catch (error) {
		proc.removeListener("SIGCONT", resume);
		resumed();
		throw error;
	}
}

/**
 * Fill the editor's Up-arrow history with a conversation's messages, oldest first, as pi
 * does when it opens a session (`populateHistory`), replacing the last conversation's.
 * pi-tui's editor keeps it in a private array, which only `addToHistory` adds to.
 */
export function fillHistory(editor: CustomEditor, messages: readonly { text: string }[]): void {
	const held = editor as unknown as { history?: string[] };
	if (Array.isArray(held.history)) held.history.length = 0;
	for (const message of messages) editor.addToHistory(message.text);
}

/** The alternate screen, set up as pi's `createInteractiveTui` sets it up (not exported). */
function fullscreen(terminal: Terminal, hardwareCursor: boolean): TuiAltScreen {
	const bottom = getKeybindings().getKeys("tui.altScreen.bottom")[0];
	const shortcut = bottom === undefined ? "" : ` · ${bottom.replace(/(^|\+)([a-z])/gu, (all) => all.toUpperCase())}`;
	return new TuiAltScreen(terminal, hardwareCursor, undefined, {
		scrollToEndIndicator: () => `\x1b[7m ↓ Jump to latest message${shortcut} \x1b[27m`,
		wheelScrollLines: "auto",
		copySelection: async (text) => {
			try {
				await copyToClipboard(text);
				return true;
			} catch (error) {
				return error instanceof Error ? error.message : String(error);
			}
		},
	});
}

/**
 * The transcript scrolling above a dock that keeps the editor and the footer
 * in view, as pi's `createChatViewport` lays them out (not exported).
 */
export function chatLayout(
	transcript: Component,
	above: readonly Component[],
	editor: Component,
	below: readonly Component[] = [],
): Component {
	const scrolling = new ScrollView(transcript, {
		follow: "end",
		primary: true,
		overscroll: "chain",
		scrollbar: "auto",
	});
	const dock = new VStack([
		...above.map((component) => ({ component, shrink: 1, minSize: 0 })),
		{ component: editor, shrink: 1, minSize: 3 },
		...below.map((component) => ({ component, shrink: 1, minSize: 0 })),
	]);
	return new VStack([
		{ component: scrolling, basis: 0, grow: 1, shrink: 1, minSize: 1 },
		{ component: dock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
	]);
}

/**
 * Leave the alternate screen, and print the transcript into the terminal's scrollback, as
 * pi does by default (`fullscreenExitOutput: "transcript"`): it hands the same components
 * to a main-screen renderer, draws them once, and stops it.
 */
function leaveFullscreen(tui: TuiAltScreen, components: readonly Component[]): void {
	tui.stop({ preserveScreen: true });
	tui.setFocus(null);
	tui.clear();
	tui.setLayoutRoot(undefined);
	const main = new TuiMainScreen(tui.terminal);
	for (const component of components) main.addChild(component);
	main.invalidate();
	main.renderNow();
	main.stop();
}

/**
 * How the transcript draws, shared by every entry: pi's Markdown theme, the tool calls'
 * components, and pi's two toggles, Ctrl+O (tools' output and summaries) and Ctrl+T
 * (thinking). One per conversation shown.
 */
export class TranscriptStyle {
	readonly markdown: MarkdownTheme;
	readonly tools: ToolCalls;
	readonly #responses = new Set<AssistantMessageComponent>();
	readonly #summaries = new Set<CompactionSummaryMessageComponent>();
	/** The model response still streaming: one component, updated as it grows, as pi's is. */
	#streaming: AssistantMessageComponent | undefined;
	#hideThinking: boolean;

	constructor(markdown: MarkdownTheme, tools: ToolCalls, options: { hideThinking?: boolean } = {}) {
		this.markdown = markdown;
		this.tools = tools;
		this.#hideThinking = options.hideThinking ?? false;
	}

	get expanded(): boolean {
		return this.tools.expanded;
	}

	get hideThinking(): boolean {
		return this.#hideThinking;
	}

	/** Expand or collapse tools' output and summaries, as Ctrl+O does in pi. */
	setExpanded(expanded: boolean): void {
		this.tools.setExpanded(expanded);
		for (const summary of this.#summaries) summary.setExpanded(expanded);
	}

	/** Show or hide thinking, as Ctrl+T does in pi. */
	setHideThinking(hide: boolean): void {
		this.#hideThinking = hide;
		for (const response of this.#responses) response.setHideThinkingBlock(hide);
		this.#streaming?.setHideThinkingBlock(hide);
	}

	/** A stored model response, as pi draws it. */
	response(message: AssistantMessage): AssistantMessageComponent {
		const component = new AssistantMessageComponent(message, this.#hideThinking, this.markdown);
		this.#responses.add(component);
		return component;
	}

	/** The streaming response's component, updated to `message`; a new one once a stored response took the last's place. */
	streaming(message: AssistantMessage): AssistantMessageComponent {
		if (this.#streaming === undefined) {
			this.#streaming = new AssistantMessageComponent(undefined, this.#hideThinking, this.markdown);
		}
		this.#streaming.updateContent(message, true);
		return this.#streaming;
	}

	/** The response stopped streaming: the next one gets a new component. */
	streamEnded(): void {
		this.#streaming = undefined;
	}

	/**
	 * A compaction's summary, as pi draws it. `tokensBefore` is the context it summarized,
	 * which Durable doesn't record: pi takes it from the last model response's usage
	 * before the compaction, as `fillTranscript` does.
	 */
	summary(text: string, tokensBefore: number): CompactionSummaryMessageComponent {
		const component = new CompactionSummaryMessageComponent(
			{ role: "compactionSummary", summary: text, tokensBefore, timestamp: 0 },
			this.markdown,
		);
		component.setExpanded(this.expanded);
		this.#summaries.add(component);
		return component;
	}

	/** Forget every component, as when the client shows another conversation. */
	clear(): void {
		this.tools.clear();
		this.#responses.clear();
		this.#summaries.clear();
		this.#streaming = undefined;
	}
}

/**
 * A line of the client's own in the transcript ("compacting in the background", an error),
 * after the entry that was newest when it appeared, so it scrolls away with the rest.
 */
export interface Notice {
	/** The newest entry shown when it appeared; undefined before any. */
	readonly after: EntryId | undefined;
	readonly component: Component;
}

/**
 * Fill `transcript` with `view`'s entries and live state, reusing the components in
 * `rendered` for entries drawn before: entries never change once stored. `notices` go
 * after the entries they came after, in the order they came, and before what's live.
 */
export function fillTranscript(
	transcript: Container,
	view: TranscriptView,
	rendered: Map<EntryId, Component>,
	style: TranscriptStyle,
	notices: readonly Notice[] = [],
): void {
	transcript.clear();
	// Entries come in id order, and notices in the order they came: before each entry go
	// the notices that appeared before it existed.
	let next = 0;
	const noticesBefore = (id: EntryId | undefined) => {
		for (; next < notices.length; next++) {
			const notice = notices[next] as Notice;
			if (id !== undefined && notice.after !== undefined && notice.after >= id) return;
			transcript.addChild(notice.component);
		}
	};
	const { tools } = style;
	const live = (view.docs["pi.live"] ?? {}) as LiveState;
	// The context the last model response so far was sent with: what a compaction after it summarized.
	let context: number | undefined;
	// The loaded entries, in order, for the run line after each run's final answer.
	const entries = view.items.flatMap((item) => (item.kind === "entry" ? [item.entry] : []));
	let at = -1;
	for (const item of view.items) {
		if (item.kind === "entry") at++;
		if (item.kind === "entry") {
			const message = item.entry.model?.[0];
			// As pi's `getAssistantUsage`: failed responses, and ones without usage, don't count.
			if (
				message?.role === "assistant" &&
				message.usage !== undefined &&
				message.stopReason !== "error" &&
				message.stopReason !== "aborted"
			) {
				const tokens = calculateContextTokens(message.usage);
				if (tokens > 0) context = tokens;
			}
		}
		if (item.kind === "earlier") transcript.addChild(new Text(dim("… earlier messages: /earlier loads them"), 1, 0));
		else if (item.kind === "gap") transcript.addChild(new Text(dim("… loading the messages missed"), 1, 0));
		else {
			noticesBefore(item.entry.id);
			let component = rendered.get(item.entry.id);
			if (component === undefined) {
				component = renderEntry(item.entry, style, context);
				// A run's final answer gets the run's line, once the run is all loaded; it never changes after.
				const run = runEndingAt(entries, at);
				if (run !== undefined) component = withRunLine(component, run);
				rendered.set(item.entry.id, component);
			}
			transcript.addChild(component);
		}
	}
	// Those after the newest entry, before what's live (the streaming response, what's queued).
	noticesBefore(undefined);
	tools.follow(live);
	for (const component of renderLive(live, view.docs["pi.inbox"] as InboxState | undefined, style)) {
		transcript.addChild(component);
	}
}

function renderEntry(entry: EntryRecord, style: TranscriptStyle, context: number | undefined): Component {
	const { tools } = style;
	const message = entry.model?.[0];
	if (entry.kind === "pi.compaction") {
		// pi's component says how many tokens were summarized; without a response before it to tell, a plain rule.
		if (context === undefined) return new Text(dim("── earlier messages were summarized ──"), 1, 1);
		return withSpace(style.summary(compactionSummary(message), context));
	}
	if (entry.kind === "pi.reset") return new Text(dim("── a new context starts here ──"), 1, 1);
	if (message === undefined || message.role === "system") return new Container();
	if (message.role === "user") {
		const text = typeof message.content === "string" ? message.content : textParts(message.content);
		return withSpace(new UserMessageComponent(text, style.markdown));
	}
	if (message.role === "assistant") return renderResponse(message, style, true);
	// Its call drew it already, as one line.
	if (MARKING_TOOLS.has(message.toolName)) return new Container();
	// A tool result settles its call's component, which draws it. One whose call isn't
	// loaded (`/earlier` brought the result's page, not the response's) draws itself until it is.
	const shown = shownResult(message, entry.data);
	if (tools.result(shown)) return new Container();
	return new OrphanResult(shown.toolCallId, tools, toolResultText(shown));
}

/** A tool result whose call isn't loaded: its last lines, until the call's component draws it. */
class OrphanResult implements Component {
	readonly #callId: string;
	readonly #tools: ToolCalls;
	readonly #text: Text;

	constructor(callId: string, tools: ToolCalls, text: Text) {
		this.#callId = callId;
		this.#tools = tools;
		this.#text = text;
	}

	render(width: number): readonly string[] {
		return this.#tools.has(this.#callId) ? [] : this.#text.render(width);
	}

	invalidate(): void {
		this.#text.invalidate();
	}
}

function toolResultText(message: ToolResultMessage): Text {
	const output = textParts(message.content).trimEnd();
	const lines = output.split("\n");
	const shown = lines.slice(-8).join("\n");
	const more = lines.length > 8 ? dim(`  … ${lines.length - 8} more lines\n`) : "";
	return new Text(`${more}${(message.isError ? red : dim)(indent(shown || "(no output)"))}`, 1, 0);
}

/**
 * A model response as pi draws it (`AssistantMessageComponent`: Markdown, thinking shown
 * or hidden, its error), followed by its tool calls (`ToolCalls`): one turn, in Durable's
 * terms. `stored` is false for the response still streaming.
 */
function renderResponse(message: AssistantMessage, style: TranscriptStyle, stored: boolean): Component {
	const { tools } = style;
	const container = new Container();
	container.addChild(stored ? style.response(message) : style.streaming(message));
	for (const part of message.content) {
		if (part.type !== "toolCall") continue;
		if (MARKING_TOOLS.has(part.name)) {
			if (stored) container.addChild(new Text(color("dim", markingLine(part.name, part.arguments)), 1, 1));
			continue;
		}
		const component = tools.call(part, stored);
		if (component !== undefined) container.addChild(component);
		if (stored && (message.stopReason === "error" || message.stopReason === "aborted")) {
			tools.failed(part, message.stopReason === "aborted" ? "Operation aborted" : message.errorMessage || "Error");
		}
	}
	return container;
}

/** The model's tools that mark the conversation: one dim line each, not a tool's block. */
const MARKING_TOOLS = new Set([ConversationDone.name, ConversationName.name]);

/** A marking tool's line: `✓ done: PR #23 merged`, `✎ named: Environment contract for pier`. */
export function markingLine(tool: string, args: Record<string, unknown>): string {
	if (tool === ConversationDone.name) return `✓ done: ${oneLineOf(args.reason)}`;
	return `✎ named: ${oneLineOf(args.name)}`;
}

const oneLineOf = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "");

/** `component`, then its run's line, dim, as cachemire draws its own: `◍ run: 3 turns · 3s · …`. */
function withRunLine(component: Component, run: Run): Component {
	const container = new Container();
	container.addChild(component);
	container.addChild(new Spacer(1));
	container.addChild(new Text(color("dim", `◍ ${runLine(run)}`), 1, 0));
	return container;
}

/** pi's components start with no blank line of their own; pi's chat puts a spacer before each. */
function withSpace(component: Component): Component {
	const container = new Container();
	container.addChild(new Spacer(1));
	container.addChild(component);
	return container;
}

/** The summary in a compaction entry, without the wrapping Durable gives it for the model. */
export function compactionSummary(message: Message | undefined): string {
	if (message === undefined || message.role !== "user") return "";
	const text = typeof message.content === "string" ? message.content : textParts(message.content);
	const match = /<summary>\n?([\s\S]*?)\n?<\/summary>\s*$/u.exec(text);
	return (match?.[1] ?? text).trim();
}

function renderLive(live: LiveState, inbox: InboxState | undefined, style: TranscriptStyle): Component[] {
	const { tools } = style;
	const components: Component[] = [];
	const partial = live.generation?.message as AssistantMessage | undefined;
	if (partial === undefined) style.streamEnded();
	else components.push(renderResponse(partial, style, false));
	if (live.generation?.retry !== undefined) {
		components.push(new Text(yellow(`retrying: ${live.generation.retry.error}`), 1, 0));
	}
	for (const slot of live.tools ?? []) {
		// Its call's component shows it, under the response that made the call.
		if (slot.status === "done" || tools.has(slot.callId) || MARKING_TOOLS.has(slot.name)) continue;
		const tail = (slot.output ?? "").trimEnd().split("\n").slice(-6).join("\n");
		components.push(
			new Text(
				`${slot.status === "running" ? yellow("●") : dim("○")} ${bold(slot.name)}${tail ? `\n${dim(indent(tail))}` : ""}`,
				1,
				0,
			),
		);
	}
	if (live.compactions !== undefined) components.push(new Text(dim("summarizing earlier messages…"), 1, 0));
	if (live.run === undefined && live.runFailure !== undefined) {
		const { reason, detail } = live.runFailure;
		// Orphaned: its blocked task was given up, and no code of it ran (`blockedNotice`).
		const text =
			reason === "orphaned"
				? `the run was given up without its cleanup: its task couldn't run here${detail ? ` (${String(detail)})` : ""}`
				: reason === "turn_limit"
					? "the run stopped at its limit of tool rounds (tools.maxTurns): send a message to go on"
					: `the run ended without an answer: ${reason}${detail ? ` (${String(detail)})` : ""}`;
		components.push(new Text(red(text), 1, 1));
	}
	for (const item of inbox?.items ?? []) {
		const text = "content" in item && typeof item.content === "string" ? item.content : "";
		if (text !== "") components.push(new Text(dim(`queued: ${text}`), 1, 0));
	}
	return components;
}

/**
 * What Durable says of a blocked task, for a person: why it can't run, and what would run
 * it. Durable's remedy is code that fits (spec section 5.4): the task waits, unchanged,
 * and runs on once it's there. Aborting it is the way out that loses something.
 */
const BLOCKED_REASONS: Record<BlockedTask["reason"], { why: string; fix: string }> = {
	missing_task: { why: "this pier doesn't have its code", fix: "a pier with the extension that defines it" },
	task_too_old: { why: "a newer pier started it", fix: "that newer pier" },
	migration_failed: {
		why: "its saved state couldn't be brought up to date",
		fix: "a pier whose code can bring it up to date",
	},
};

/** The editor's border while ordinary tasks are blocked: short, as it shares the line. */
export function blockedLine(tasks: readonly BlockedTask[]): string {
	const first = tasks[0];
	if (first === undefined) return "";
	const why = tasks.length === 1 ? BLOCKED_REASONS[first.reason].why : `${tasks.length} tasks can't run`;
	return `Blocked: ${why} · Esc gives it up`;
}

/**
 * The transcript's line when tasks become blocked: what, why, what would run it, and that
 * giving it up skips its cleanup (Durable orphans it: no code of the task runs).
 */
export function blockedNotice(tasks: readonly BlockedTask[]): string {
	const lines = tasks.map((task) => {
		const { why, fix } = BLOCKED_REASONS[task.reason];
		const holds = task.background ? "It runs in the background, so the conversation goes on." : "";
		return [
			`${task.kind} (task ${task.id}) can't run here: ${why} (${task.reason}).`,
			`It waits for ${fix}, and carries on there.`,
			holds,
		]
			.filter((line) => line !== "")
			.join(" ");
	});
	const ordinary = tasks.some((task) => !task.background);
	const out = ordinary
		? "Esc gives it up instead, without the cleanup its own code would do."
		: "It holds nothing up, and Esc doesn't reach it; nothing in pier ends it yet.";
	return `${lines.join("\n")}\n${out}`;
}

/** The footer's first words: which conversation, its name and state, and whether the daemon is there. */
export function statusText(
	number: number | undefined | null,
	name: string | undefined,
	state: ConversationState | undefined,
	connected: boolean,
): string {
	// A run going shows as pi's working line in the editor's border too; working isn't marked twice.
	const conversation = paneTitle(
		number,
		name === undefined ? undefined : truncateName(name),
		state === "working" ? undefined : state,
	);
	return connected ? conversation : `${yellow("reconnecting…")} · ${conversation}`;
}

const truncateName = (name: string) => (name.length > 50 ? `${name.slice(0, 49)}…` : name);

function textParts(content: readonly { type: string; text?: string }[] | string): string {
	if (typeof content === "string") return content;
	return content.map((part) => (part.type === "text" ? (part.text ?? "") : `[${part.type}]`)).join("");
}

function indent(text: string): string {
	return text
		.split("\n")
		.map((line) => `  ${line}`)
		.join("\n");
}
