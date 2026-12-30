// Pi Roam behind the terminal client: its sessions as the client's conversations, and the
// client's requests as calls on Roam (src/layer/roam/). What differs from the daemon:
//
// - A session is known by a long id, which people never see. The client's numbers only tell
//   sessions apart within one run of it.
// - A new conversation is a draft: Roam makes the session with its first message, as Roam's
//   page does, so none is left behind that nothing was said in.
// - Done is archived: Roam shows nothing of such a session, so opening one restores it.
// - What a Stop withdrew comes back to the editor.
//
// Roam tells its API's users nothing of a task Durable can't run (its Debug pane alone shows
// one), so no conversation shows as blocked.
import { realpath } from "node:fs/promises";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ConversationId, ConversationView, Cursor, SubmissionId, TaskId } from "@earendil-works/pi-durable";
import { type ConversationMarks, stateOf } from "../layer/conversation.ts";
import { uuidv7 } from "../layer/roam/api.ts";
import {
	chosenModel,
	type ModelChoice,
	type RoamArchived,
	type RoamClient,
	type RoamConversation,
	RoamGone,
	type RoamModel,
	type RoamPlace,
	type RoamSession,
	type SessionId,
} from "../layer/roam/client.ts";
import { RoamRefused } from "../layer/roam/sign-in.ts";
import { type Backend, type Connection, type ConnectionEvent, Refused } from "./connection.ts";
import type { AttachTarget, ConversationSummary, Method, Methods } from "./protocol.ts";

/** pi's thinking levels, in order. */
const LEVELS: readonly ModelThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** A session as this run of the client knows it, by number; one not made yet has a draft instead of an id. */
interface Known {
	readonly number: number;
	session?: SessionId;
	draft?: { place: RoamPlace; model: ModelChoice | null };
	/** Sent, with no answer before the connection dropped: sent again, under the same id, on the next one. */
	readonly unsent: Message[];
}

interface Message {
	readonly text: string;
	readonly whenBusy: "steer" | "followUp";
	readonly requestId: string;
}

export class RoamBackend implements Backend {
	readonly name = "Roam";
	readonly numbered = false;
	readonly without: ReadonlySet<string> = new Set(["fork", "tree"]);
	readonly descriptions = {
		resume: "Open another session",
		new: "Start a new session here",
		done: "Archive this session; opening it from /resume brings it back",
		name: "Name this session",
	};
	readonly #signIn: () => Promise<RoamClient>;
	readonly #known: Known[] = [];

	constructor(signIn: () => Promise<RoamClient>) {
		this.#signIn = signIn;
	}

	async connect(): Promise<RoamConnection> {
		try {
			return new RoamConnection(await this.#signIn(), this);
		} catch (error) {
			throw refusal(error);
		}
	}

	/** The number `session` has here, given at its first mention. */
	numberOf(session: SessionId): number {
		const known = this.#known.find((each) => each.session === session) ?? this.#add({ session });
		return known.number;
	}

	/** @internal */
	draft(place: RoamPlace): Known {
		return this.#add({ draft: { place, model: place.model } });
	}

	/** @internal */
	known(number: number): Known {
		const known = this.#known[number - 1];
		if (known === undefined) throw new Refused("No such session: pick one from /resume's menu");
		return known;
	}

	/** What was sent and never answered, for the user to know of as they leave. */
	get unsent(): string[] {
		return this.#known.flatMap((each) => each.unsent.map((message) => message.text));
	}

	#add(known: Pick<Known, "session" | "draft">): Known {
		const added = { ...known, number: this.#known.length + 1, unsent: [] };
		this.#known.push(added);
		return added;
	}
}

type Requests = { [M in Method]?: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export class RoamConnection implements Connection {
	readonly #client: RoamClient;
	readonly #backend: RoamBackend;
	readonly #listeners = new Set<(event: ConnectionEvent) => void>();
	/** The session attached, and its conversation once it's made. */
	#at: Known | undefined;
	#conversation: RoamConversation | undefined;
	/** What was last told of the session attached. */
	#marks: ConversationMarks = {};
	#needsYou = false;
	/** Whether the session attached was archived from here, so its end is no news. */
	#archived: boolean = false;
	/** Attaching and sending go one at a time: a second message mustn't make a second session. */
	#turn: Promise<unknown> = Promise.resolve();
	#models: { at: Known; made: boolean; list: Promise<RoamModel[]> } | undefined;

	constructor(client: RoamClient, backend: RoamBackend) {
		this.#client = client;
		this.#backend = backend;
	}

	get connected(): boolean {
		return this.#client.connected;
	}

	get closed(): Promise<void> {
		return this.#client.closed;
	}

	onEvent(listener: (event: ConnectionEvent) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	close(): void {
		this.#client.close();
	}

	async request<M extends Method>(method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]> {
		if (!this.connected) throw new Error("Not connected to Roam");
		const does = this.#requests[method];
		if (does === undefined) throw new Refused(`Roam has no /${method} yet`);
		try {
			return await does(params);
		} catch (error) {
			throw refusal(error);
		}
	}

	readonly #requests: Requests = {
		attach: ({ target, cwd }) => this.#inTurn(() => this.#attach(target, cwd)),
		detach: async () => {
			this.#leave();
			return {};
		},
		submit: async ({ text, whenBusy }) => {
			const at = this.#attached();
			await this.#inTurn(() => this.#submit(at, { text, whenBusy: whenBusy ?? "followUp", requestId: uuidv7() }));
			// The client has no use for a submission's id, which Roam doesn't tell.
			return { submission: 0 as SubmissionId };
		},
		dequeue: async () => ({ texts: (await this.#conversation?.withdraw()) ?? [] }),
		abort: async () => {
			const conversation = this.#conversation;
			if (conversation === undefined) return {};
			await conversation.stop();
			return { texts: await conversation.takeReturned() };
		},
		compact: async ({ instructions }) => {
			const conversation = this.#made();
			const at = this.#attached();
			// Roam answers once it's done; the client says it's going on meanwhile.
			void conversation.compact(instructions).catch((error: unknown) => {
				if (this.connected) this.#tell(at, { event: "notice", text: `couldn't compact: ${messageOf(error)}` });
			});
			return { task: 0 as TaskId };
		},
		configure: (change) => this.#configure(change),
		models: async () => ({
			models: (await this.#modelList()).map(({ provider, info }) => ({
				provider,
				id: info.model,
				name: info.name,
				thinkingLevels: info.thinkingLevels,
			})),
		}),
		model: async ({ provider, modelId }) => {
			const models = await this.#modelList();
			// The client keeps an answer, and asks again after an error.
			if (models.length === 0) throw new Error("Roam has listed no models yet");
			const found = models.find((each) => each.provider === provider && each.info.model === modelId);
			return found === undefined ? {} : { contextWindow: found.info.contextWindow };
		},
		// All of them, whatever the limit: a cut would take the archived ones, which come last.
		list: async ({ cwd }) => {
			if (cwd !== undefined) {
				// Without the archived ones, whose folder Roam doesn't tell.
				const folder = await realpath(cwd);
				const here = (await this.#client.sessions()).filter((session) => session.folder === folder);
				return { conversations: here.map((session) => this.#summary(session)) };
			}
			const [sessions, archived] = await Promise.all([this.#client.sessions(), this.#client.archived()]);
			return {
				conversations: [
					...sessions.map((session) => this.#summary(session)),
					...archived.map((session) => this.#archivedSummary(session)),
				],
			};
		},
		read: async ({ answeredAt }) => {
			const session = this.#at?.session;
			if (session !== undefined) await this.#read(session, answeredAt);
			return {};
		},
		done: async () => {
			const at = this.#attached();
			if (at.session === undefined) return { marked: false };
			if (this.#busy()) throw new Refused("it's still working, and archiving would stop it: Esc first");
			this.#archived = true;
			try {
				await this.#client.archive(at.session);
			} catch (error) {
				this.#archived = false;
				throw error;
			}
			return { marked: true, archived: true };
		},
		name: async ({ name }) => {
			if (name === undefined) throw new Refused("/name takes a name");
			this.#made();
			const session = this.#attached().session as SessionId;
			await this.#client.rename(session, name);
			return { name };
		},
		entries: async (query) => {
			const { entries, more } = await this.#made().entries(query);
			// The transcript only looks whether there's a cursor: it asks by entry, not by it.
			return more ? { entries, next: "more" as unknown as Cursor } : { entries };
		},
	} satisfies Requests as Requests;

	#attached(): Known {
		if (this.#at === undefined) throw new Refused("Not attached to a session");
		return this.#at;
	}

	/** The conversation attached, for what a draft can't do. */
	#made(): RoamConversation {
		if (this.#conversation === undefined) throw new Refused("nothing was sent in this session yet");
		return this.#conversation;
	}

	#busy(): boolean {
		return this.#conversation !== undefined && this.#conversation.view.docs["pi.live"]?.run !== undefined;
	}

	#inTurn<T>(run: () => Promise<T>): Promise<T> {
		const turn = this.#turn.then(run, run);
		this.#turn = turn.catch(() => {});
		return turn;
	}

	async #attach(target: AttachTarget, cwd: string): Promise<Methods["attach"]["result"]> {
		const at = await this.#find(target, cwd);
		const number = at.number;
		const conversation = number as ConversationId;
		if (at.session === undefined) {
			this.#leave();
			this.#at = at;
			this.#tell(at, { event: "view", view: this.#draftView(at) });
			const { project } = (at.draft as { place: RoamPlace }).place;
			const note = `new session in ${project === undefined ? "no project" : `the project ${project}`}; Roam makes it with your first message`;
			return { conversation, number, created: true, note };
		}
		const { opened, restored } = await this.#open(at.session, target.kind === "number");
		this.#leave();
		this.#at = at;
		this.#show(at, opened);
		// What was sent as the connection dropped.
		await this.#resend(at);
		const note = "restored from Roam's archive; /done archives it again";
		return { conversation, number, created: false, ...(restored ? { note } : {}) };
	}

	/**
	 * Open `session`, brought back from the archive first if it's there and `restore` says so:
	 * when a person picked it, not when a client that showed it as it was archived comes back.
	 */
	async #open(session: SessionId, restore: boolean): Promise<{ opened: RoamConversation; restored: boolean }> {
		const open = () => this.#client.open(session, (changed) => this.#changed(changed));
		try {
			return { opened: await open(), restored: false };
		} catch (error) {
			if (!(restore && error instanceof RoamGone)) throw error;
			const archived = (await this.#client.archived()).find((each) => each.session === session);
			if (archived === undefined) throw error;
			await this.#client.restore(archived);
			return { opened: await open(), restored: true };
		}
	}

	async #find(target: AttachTarget, cwd: string): Promise<Known> {
		switch (target.kind) {
			case "id":
			case "number":
				return this.#backend.known(target.kind === "id" ? target.id : target.number);
			case "continue": {
				const folder = await realpath(cwd);
				const newest = (await this.#client.sessions()).find((session) => session.folder === folder);
				if (newest !== undefined) return this.#backend.known(this.#backend.numberOf(newest.session));
				break;
			}
			case "new":
				break;
		}
		return this.#backend.draft(await this.#client.place(cwd));
	}

	#leave(): void {
		this.#conversation?.close();
		this.#conversation = undefined;
		this.#at = undefined;
		this.#archived = false;
	}

	/** `opened` is the conversation attached from now on: its first view, then its marks. */
	#show(at: Known, opened: RoamConversation): void {
		this.#conversation = opened;
		this.#marks = {};
		this.#needsYou = false;
		this.#tell(at, { event: "view", view: opened.view });
		this.#tellMarks(at, opened);
	}

	#changed(conversation: RoamConversation): void {
		const at = this.#at;
		// Still opening, or left.
		if (at === undefined || conversation !== this.#conversation) return;
		if (conversation.ended !== undefined) {
			if (!this.#archived) this.#tell(at, { event: "ended", reason: conversation.ended });
			return;
		}
		this.#tellMarks(at, conversation);
		this.#tell(at, { event: "changed", view: conversation.view });
	}

	#tellMarks(at: Known, conversation: RoamConversation): void {
		const { name, readAt, needsYou } = conversation.marks;
		if (name !== this.#marks.name || readAt !== this.#marks.readAt) {
			this.#marks = { ...(name === undefined ? {} : { name }), ...(readAt === undefined ? {} : { readAt }) };
			this.#tell(at, { event: "marks", marks: this.#marks });
		}
		if (needsYou && !this.#needsYou) {
			this.#tell(at, {
				event: "notice",
				text: `this session waits for your answer on Roam's page: ${this.#client.page}`,
			});
		}
		this.#needsYou = needsYou;
	}

	#tell(at: Known, event: Told): void {
		for (const listener of this.#listeners) listener({ ...event, conversation: at.number as ConversationId });
	}

	#draftView({ draft }: Known): ConversationView {
		const { place, model } = draft as NonNullable<Known["draft"]>;
		const agent = {
			cwd: place.folder,
			...(model === null ? {} : chosenModel(model, place.providers.get(model.provider)?.name)),
		};
		return { conversation: {}, entries: [], docs: { "pi.agent": agent } } as unknown as ConversationView;
	}

	/** Send `message` in `at`, whose session is made now if it's a draft. */
	async #submit(at: Known, message: Message): Promise<void> {
		if (at !== this.#at) throw new Refused("the session was left before the message went");
		if (at.session === undefined) await this.#make(at);
		at.unsent.push(message);
		await this.#resend(at);
	}

	async #make(at: Known): Promise<void> {
		const { place, model } = at.draft as NonNullable<Known["draft"]>;
		if (model === null) throw new Refused("no model is set for new sessions: pick one with /model first");
		const session = await this.#client.make(place, model);
		at.session = session;
		delete at.draft;
		// Read so far, so its first answer makes it one that waits, if nobody is looking.
		await this.#read(session, 0);
		const opened = await this.#client.open(session, (changed) => this.#changed(changed));
		this.#show(at, opened);
	}

	/** Send what `at` has unsent, in order. What a dropped connection leaves stays, for the next one's attach. */
	async #resend(at: Known): Promise<void> {
		const conversation = this.#conversation;
		if (conversation === undefined) throw new Error("The session isn't open");
		for (let message = at.unsent[0]; message !== undefined; message = at.unsent[0]) {
			try {
				// biome-ignore lint/performance/noAwaitInLoops: messages go in the order they were written
				await conversation.send(message.text, message.whenBusy, message.requestId);
			} catch (error) {
				if (!this.connected) return;
				at.unsent.shift();
				throw error;
			}
			at.unsent.shift();
		}
	}

	/**
	 * Roam keeps no mark of 0, and takes a session without one as never unread; 1 says it was
	 * shown before any answer.
	 */
	#read(session: SessionId, answeredAt: number): Promise<void> {
		return this.#client.read(session, Math.max(1, answeredAt));
	}

	#modelList(): Promise<RoamModel[]> {
		const at = this.#attached();
		const made = at.session !== undefined;
		if (this.#models?.at !== at || this.#models.made !== made) {
			const list =
				at.session === undefined
					? this.#client.models((at.draft as { place: RoamPlace }).place.workspace, "new")
					: this.#client.models(at.session, "own");
			this.#models = { at, made, list };
			// Asked again next time, if it failed, or came before a provider of a Roam just started had listed any.
			const forget = () => {
				if (this.#models?.list === list) this.#models = undefined;
			};
			list.then((found) => {
				if (found.length === 0) forget();
			}, forget);
		}
		return this.#models.list;
	}

	async #configure(change: Methods["configure"]["params"]): Promise<Methods["configure"]["result"]> {
		const at = this.#attached();
		const models = await this.#modelList();
		const now = at.draft === undefined ? this.#made().model : at.draft.model;
		const wanted = change.model;
		const found =
			wanted === undefined
				? models.find((each) => each.providerId === now?.provider && each.info.model === now.model)
				: models.find((each) => each.provider === wanted.provider && each.info.model === wanted.modelId);
		if (found === undefined) {
			throw new Refused(
				wanted === undefined
					? "Roam doesn't offer this session's model now: pick one with /model"
					: `Roam offers no model ${wanted.provider}/${wanted.modelId} here`,
			);
		}
		const thinking = levelOf(change.thinkingLevel ?? now?.thinking ?? "off", found.info.thinkingLevels);
		const model: ModelChoice = { provider: found.providerId, model: found.info.model, thinking };
		if (at.draft === undefined) await this.#made().setModel(model);
		else {
			at.draft.model = model;
			if (at === this.#at) this.#tell(at, { event: "changed", view: this.#draftView(at) });
		}
		return { thinkingLevel: thinking };
	}

	#archivedSummary({ session, name, archivedAt }: RoamArchived): ConversationSummary {
		const number = this.#backend.numberOf(session);
		return {
			id: number as ConversationId,
			number,
			...(name === undefined ? {} : { name }),
			busy: false,
			state: "done",
			active: archivedAt,
		};
	}

	#summary(session: RoamSession): ConversationSummary {
		const number = this.#backend.numberOf(session.session);
		const { working, needsYou, answeredAt, readAt } = session;
		const state = needsYou ? "waiting" : stateOf({ blocked: false, working, answeredAt, readAt, done: false });
		return {
			id: number as ConversationId,
			number,
			...(session.folder === undefined ? {} : { cwd: session.folder }),
			...(session.name === undefined ? {} : { name: session.name }),
			busy: working,
			...(state === undefined ? {} : { state }),
			active: session.active,
		};
	}
}

/** An event, before it says which conversation it's of. */
type Told = ConnectionEvent extends infer Each ? (Each extends unknown ? Omit<Each, "conversation"> : never) : never;

/** `asked`, or the nearest level the model has: the next higher one, else its highest, as pi and Roam clamp it. */
export function levelOf(asked: ModelThinkingLevel, levels: readonly ModelThinkingLevel[]): ModelThinkingLevel {
	return levels.find((each) => LEVELS.indexOf(each) >= LEVELS.indexOf(asked)) ?? levels.at(-1) ?? "off";
}

/** Roam's refusal, as the client takes one from the daemon. */
const refusal = (error: unknown) =>
	error instanceof RoamRefused ? new Refused(error.message, { cause: error }) : error;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
