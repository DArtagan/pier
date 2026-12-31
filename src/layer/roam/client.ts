// A client of Pi Roam, for a terminal: one signed-in connection, what it lists, and a
// session's conversation held over it. It keeps nothing: a dropped connection is over, and the
// caller connects again. Everything is asked of the server when it's wanted, which is quick
// (the folders of 90 sessions took 30 ms) and starts no session's worker; opening a
// conversation does.
import { realpath } from "node:fs/promises";
import { sep } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ConversationView, EntryId, EntryRecord } from "@earendil-works/pi-durable";
import { WebSocket } from "ws";
import {
	AgentConversation,
	AgentKind,
	ArchivedList,
	builtInModelProviders,
	CLAUDE_CODE,
	ClaudeModels,
	CompatibleKind,
	type Context,
	type ConversationKey,
	type Ctx,
	createHost,
	type Host,
	idOf,
	isChordError,
	LINK_PROTOCOL,
	type MachineId,
	type ModelChoice,
	type ModelInfo,
	ModelProvider,
	MyMarks,
	type NativeWatchable,
	PI_WORKSPACE,
	Project,
	ReadAt,
	type Reference,
	RolePlaces,
	SessionDefaultsKind,
	type SessionId,
	SessionModels,
	SessionWorkspace,
	sessionOf,
	ThingsList,
	ThisDevice,
	until,
	uuidv7,
	type WebSocketLike,
	type WithTicks,
	Workspace,
	type WorkspaceId,
	webSocketLink,
	withAbortSignal,
	withTicks,
} from "./api.ts";
import { ownerToken, RoamRefused, roamAddress } from "./sign-in.ts";
import { type Chosen, queuedByPeople, shownEntry, shownView } from "./view.ts";

export type { ModelChoice, SessionId, WorkspaceId } from "./api.ts";

/** What a session is called until its first message names it: Roam's page calls one so too. */
const UNNAMED = "Session";

/** How long a question to the server may take; a slow model or tool is never waited for by one. */
const ANSWER_MS = 20_000;
/** A worker starts for a conversation opened: Roam allows it longer. */
const OPEN_MS = 60_000;

const within = (ms: number) => withAbortSignal(AbortSignal.timeout(ms), context);

/** A session as a list shows it. */
export interface RoamSession {
	readonly session: SessionId;
	/** The workspace it's in. */
	readonly parent: WorkspaceId;
	/** Its name, which its first message gives it; none before. */
	readonly name?: string;
	/** The folder it works in, on this machine; none if it works nowhere, or on another. */
	readonly folder?: string;
	/** When it was last active. */
	readonly active: number;
	readonly working: boolean;
	/** Whether it waits for a person: an approval, a question. */
	readonly needsYou: boolean;
	/** Its newest final answer's time, and that of the newest one its owner has seen. */
	readonly answeredAt?: number;
	readonly readAt?: number;
}

/** An archived session. Roam tells no more of one: not its folder, nor what's in it. */
export interface RoamArchived {
	readonly session: SessionId;
	readonly parent: WorkspaceId;
	readonly name?: string;
	readonly archivedAt: number;
}

/** A model a session can run. */
export interface RoamModel {
	/** The provider's name as people know it from pi: `claude-code`, `anthropic`. */
	readonly provider: string;
	/** Roam's own id of it, which a choice names. */
	readonly providerId: ModelChoice["provider"];
	readonly info: ModelInfo;
}

/** Where a new session goes: the workspace, the folder as Roam spells it, and the model it would start with. */
export interface RoamPlace {
	readonly workspace: WorkspaceId;
	/** The project's name; none for Global. */
	readonly project?: string;
	readonly providers: Providers;
	readonly folder: string;
	readonly model: ModelChoice | null;
}

export class RoamClient {
	readonly #host: Host;
	readonly #socket: WebSocket;
	/** Roam's page, for what only it can do. */
	readonly page: string;
	/** Settles when the connection ends, from either side. */
	readonly closed: Promise<void>;

	private constructor(host: Host, socket: WebSocket, page: string) {
		this.#host = host;
		this.#socket = socket;
		this.page = page;
		this.closed = new Promise((resolve) => {
			socket.once("close", () => {
				// Ends every reference and call; nothing it could still reject matters.
				void host.close(context).catch(() => {});
				resolve();
			});
		});
	}

	/** Sign in to the Roam on data directory `dir`, with the token kept in `tokenFile` or a new one. */
	static async signIn(dir: string, tokenFile: string): Promise<RoamClient> {
		const { host } = await roamAddress(dir);
		try {
			return await RoamClient.connect(host, await ownerToken(dir, tokenFile));
		} catch (error) {
			if (!(error instanceof SignedOut)) throw error;
			return RoamClient.connect(host, await ownerToken(dir, tokenFile, { renew: true }));
		}
	}

	/**
	 * Connect to the Roam at `address` (`127.0.0.1:<port>`) with a sign-in's `token`. Roam
	 * refuses a caller by any address but its own, so one reached through another port is
	 * called by its `own`.
	 */
	static async connect(address: string, token: string, own = address): Promise<RoamClient> {
		const host = createHost({ onError: () => {} });
		await host.load([], context);
		const socket = new WebSocket(`ws://${address}/chord`, LINK_PROTOCOL, {
			headers: { authorization: `Bearer ${token}`, host: own },
			handshakeTimeout: ANSWER_MS,
		});
		// Before the socket opens: the link sends what's asked meanwhile once it does.
		host.connect(webSocketLink(socket as unknown as WebSocketLike), { principal: { kind: "server" } }, context);
		try {
			await new Promise<void>((resolve, reject) => {
				socket.once("open", resolve);
				socket.once("error", reject);
				socket.once("unexpected-response", (request, response) => {
					request.destroy();
					const status = response.statusCode;
					reject(
						status === 401
							? new SignedOut("Pi Roam refused the sign-in")
							: new Error(`Pi Roam answered HTTP ${status}`),
					);
				});
			});
		} catch (error) {
			await host.close(context).catch(() => {});
			throw error;
		}
		// A socket's error is followed by its close, which `closed` tells.
		socket.on("error", () => {});
		return new RoamClient(host, socket, `http://${address}/`);
	}

	get connected(): boolean {
		return this.#socket.readyState === WebSocket.OPEN;
	}

	close(): void {
		this.#socket.close();
	}

	/** Every session that isn't archived, the last active first. */
	async sessions(): Promise<RoamSession[]> {
		return this.#ask(async (ctx) => {
			const machine = await this.#machine(ctx);
			const places = await this.#places(ctx, SessionWorkspace.name);
			// Each parent's list has what the places don't: a session's summary, and its owner's marks.
			const parents = [...new Set(places.flatMap((place) => place.path.at(-2)?.workspace ?? []))];
			const rows = (
				await Promise.all(
					parents.map(async (parent) => {
						const { children } = await ctx.get(Workspace, { workspace: parent });
						const list = await until(children, () => true, ctx);
						return list.rows.map((row) => ({ row, parent }));
					}),
				)
			).flat();
			const sessions = await Promise.all(
				rows.map(async ({ row, parent }): Promise<RoamSession[]> => {
					if (row.kind !== SessionWorkspace.name || row.presence.kind !== "present") return [];
					const { touchedAt, attention, summary, marks } = row.presence;
					const session = sessionOf(row.workspace);
					// One may be archived between the two questions, and is then left out.
					const location = await this.#agent(ctx, session).then(
						(agent) => agent.location.value,
						() => undefined,
					);
					if (location === undefined) return [];
					return [
						{
							session,
							parent,
							...(row.name === UNNAMED ? {} : { name: row.name }),
							...(location?.machine === machine ? { folder: location.folder } : {}),
							active: touchedAt,
							working: attention === "working" || summary?.run === "busy",
							needsYou: attention === "needs-you",
							...marksOf(summary, marks),
						},
					];
				}),
			);
			return sessions.flat().sort((a, b) => b.active - a.active);
		});
	}

	/** Every archived session, the last archived first; not those in an archived project, which come back with it. */
	async archived(): Promise<RoamArchived[]> {
		return this.#ask(async (ctx) => {
			const { info } = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
			// Followed throughout: a list nobody follows starts over at its first page.
			const at = { workspace: info.value.workspace, screen: uuidv7() };
			const archive = await this.#host.get(ArchivedList, at, ctx, { follow: ["list"] });
			try {
				let list = await until(archive.list, () => true, ctx);
				while (list.moreAfter) {
					const had = list.rows.length;
					// biome-ignore lint/performance/noAwaitInLoops: a page at a time, each after the last
					await archive.more(ctx);
					list = await until(archive.list, (value) => value.rows.length > had || !value.moreAfter, ctx);
				}
				return list.rows.flatMap(({ workspace, kind, name, parent, archivedAt }) =>
					kind === SessionWorkspace.name
						? [{ session: sessionOf(workspace), parent, ...(name === UNNAMED ? {} : { name }), archivedAt }]
						: [],
				);
			} finally {
				archive.release();
			}
		});
	}

	/** Bring an archived session back. */
	async restore({ session, parent }: RoamArchived): Promise<void> {
		await this.#ask(async (ctx) => {
			const above = withTicks(await ctx.get(Workspace, { workspace: parent }), "move");
			if (above === undefined) throw new RoamRefused("This session can't be restored here");
			await above.archiveWorkspace({ workspace: session, archived: false }, ctx);
		});
	}

	/**
	 * Where a new session in `cwd` goes: the project whose folder is `cwd` or the nearest above
	 * it, else Global.
	 */
	async place(cwd: string): Promise<RoamPlace> {
		const folder = await placed(cwd);
		return this.#ask(async (ctx) => {
			const machine = await this.#machine(ctx);
			const projects = await Promise.all(
				(await this.#places(ctx, Project.name)).map(async ({ workspace, name }) => {
					const location = (await this.#defaults(ctx, workspace, "here"))?.location;
					if (location?.kind !== "folder" || location.location.machine !== machine) return [];
					const at = location.location.folder as string;
					return folder === at || folder.startsWith(at.endsWith(sep) ? at : at + sep) ? [{ workspace, name, at }] : [];
				}),
			);
			const [nearest] = projects.flat().sort((a, b) => b.at.length - a.at.length);
			const at = nearest?.workspace ?? (await ctx.get(Workspace, { workspace: PI_WORKSPACE })).info.value.workspace;
			const model = (await this.#defaults(ctx, at, ""))?.model ?? null;
			const providers = await this.#providers(ctx, at);
			return { workspace: at, ...(nearest === undefined ? {} : { project: nearest.name }), providers, folder, model };
		});
	}

	/** Make a session at `place`, on `model`; its first message will name it. */
	async make(place: RoamPlace, model: ModelChoice): Promise<SessionId> {
		return this.#ask(async (ctx) => {
			const parent = withTicks(await ctx.get(Workspace, { workspace: place.workspace }), "make");
			if (parent === undefined) throw new RoamRefused("No session can be made here");
			const location = { machine: await this.#machine(ctx), folder: place.folder };
			const { workspace } = await parent.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: UNNAMED,
					input: { model, location: { kind: "folder", location }, nameFromFirstMessage: true },
				},
				ctx,
			);
			return sessionOf(workspace);
		});
	}

	/**
	 * The models `workspace`'s agents may use: a session's own (`own`), or a new session's there
	 * (`new`). A provider that's another plugin's is left out: only a provider's own code can
	 * hold it, and this has Claude Code's and pi's.
	 */
	async models(workspace: WorkspaceId, agents: "own" | "new"): Promise<RoamModel[]> {
		return this.#ask(async (ctx) => {
			const offered = await ctx.get(SessionModels, { workspace, agents });
			await until(offered.complete, (complete) => complete, ctx);
			const kinds = await this.#providers(ctx, workspace);
			const known = [ClaudeModels, CompatibleKind, ...builtInModelProviders()];
			const lists = await Promise.all(
				offered.providers.value.map(async (providerId) => {
					const kind = kinds.get(providerId);
					const contract = known.find((each) => each.name === kind?.kind)?.contract;
					if (kind === undefined || contract === undefined) return [];
					const provider = (await ctx.get(
						contract as typeof ClaudeModels.contract,
						{
							workspace,
							thing: providerId,
						} as never,
					)) as unknown as Reference<typeof ClaudeModels.contract>;
					const { rows } = await until(provider.models, () => true, ctx);
					return rows.map((info): RoamModel => ({ provider: kind.name, providerId, info }));
				}),
			);
			return lists.flat();
		});
	}

	/** Open `session`'s main conversation, which starts its worker; `changed` hears of each change, from the first view on. */
	async open(session: SessionId, changed: (conversation: RoamConversation) => void): Promise<RoamConversation> {
		const found = await this.#ask(async (ctx) => {
			const thing = await this.#agentThing(ctx, session);
			const { main } = await ctx.get(AgentKind.contract, { workspace: session, thing });
			const [key, { info }, providers] = await Promise.all([
				until(main, (value) => value !== null, ctx),
				ctx.get(Workspace, { workspace: session }),
				this.#providers(ctx, session),
			]);
			return { thing, key: key as ConversationKey, parent: info.value.parent, providers };
		}).catch((error: unknown) => {
			// Roam says as little of one that's gone as of one that never was.
			const gone = error instanceof RoamRefused && isChordError(error.cause, "forbidden");
			throw gone ? new RoamGone("the session isn't there any more: archived, or deleted", { cause: error }) : error;
		});
		const wait = within(OPEN_MS);
		const held: { release(): void }[] = [];
		const hold = <R extends { release(): void }>(ref: Promise<R>): Promise<R> =>
			ref.then((each) => {
				held.push(each);
				return each;
			});
		const release = () => {
			for (const each of held) each.release();
		};
		try {
			const host = this.#host;
			const [conversation, agent, parent] = await Promise.all([
				hold(host.get(AgentConversation, { session, conversation: found.key }, wait)),
				hold(host.get(AgentKind.contract, { workspace: session, thing: found.thing }, wait, { follow: ["settings"] })),
				hold(host.get(Workspace, { workspace: found.parent ?? PI_WORKSPACE }, wait, { follow: ["children"] })),
			]);
			const { key, providers } = found;
			const readable = allowed(withTicks(conversation, "read"));
			const all = { session, key, conversation: readable, agent, parent, providers, release };
			const opened = new RoamConversation(all, changed);
			await opened.start(wait);
			return opened;
		} catch (error) {
			release();
			throw told(error);
		}
	}

	/** Give `session` a name, which its first message then doesn't. */
	async rename(session: SessionId, name: string): Promise<void> {
		await this.#ask(async (ctx) => {
			const workspace = withTicks(await ctx.get(Workspace, { workspace: session }), "rename");
			if (workspace === undefined) throw new RoamRefused("This session can't be renamed here");
			await workspace.setName({ name }, ctx);
		});
	}

	/** Archive `session`: it's hidden, and takes no message, until it's restored (`restore`, or on Roam's page). */
	async archive(session: SessionId): Promise<void> {
		await this.#ask(async (ctx) => {
			const { info } = await ctx.get(Workspace, { workspace: session });
			const { parent } = info.value;
			const above = parent === null ? undefined : withTicks(await ctx.get(Workspace, { workspace: parent }), "move");
			if (above === undefined) throw new RoamRefused("This session can't be archived here");
			await above.archiveWorkspace({ workspace: session, archived: true }, ctx);
		});
	}

	/** Mark `session` read up to its answer of `answeredAt`. The mark only rises: one that's further on stays. */
	async read(session: SessionId, answeredAt: number): Promise<void> {
		try {
			await this.#ask(async (ctx) => {
				const marks = await ctx.get(MyMarks, {});
				await marks.set({ workspace: session, row: session, mark: ReadAt.name, value: answeredAt }, ctx);
			});
		} catch (error) {
			// It's past that already, as another client set it.
			if (!(error instanceof RoamRefused && isChordError(error.cause, "invalid"))) throw error;
		}
	}

	/** Ask the server something: what `run` holds is let go when it's done, and a refusal says so. */
	async #ask<T>(run: (ctx: Ctx) => Promise<T>): Promise<T> {
		try {
			return await this.#host.root(run, within(ANSWER_MS));
		} catch (error) {
			throw told(error);
		}
	}

	/** The machine Roam runs on, which is this one. */
	async #machine(ctx: Ctx): Promise<MachineId> {
		const { list } = await ctx.get(ThingsList, { workspace: PI_WORKSPACE, kind: ThisDevice.name, from: "" });
		const [device] = (await until(list, (value) => value.rows.length > 0, ctx)).rows;
		return device?.thing as unknown as MachineId;
	}

	/** Every workspace of `kind` its owner has a role in. */
	async #places(ctx: Ctx, kind: string) {
		const { list } = await ctx.get(RolePlaces, {
			under: PI_WORKSPACE,
			kind,
			containers: false,
			makes: kind === Project.name ? SessionWorkspace.name : "",
			activity: false,
		});
		return (await until(list, () => true, ctx)).rows;
	}

	/** The session defaults that hold in `workspace`, or only those of its own (`here`). */
	async #defaults(ctx: Ctx, workspace: WorkspaceId, from: "" | "here") {
		const { list } = await ctx.get(ThingsList, { workspace, kind: SessionDefaultsKind.name, from });
		// Nearest last.
		const row = (await until(list, () => true, ctx)).rows.findLast((each) => !each.hidden);
		const thing = row === undefined ? undefined : idOf(SessionDefaultsKind, row);
		if (thing === undefined) return;
		return withTicks(await ctx.get(SessionDefaultsKind.contract, { workspace, thing }), "read")?.defaults.value;
	}

	async #agentThing(ctx: Ctx, session: SessionId) {
		const { list } = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(list, (value) => value.rows.length > 0, ctx)).rows;
		const thing = row === undefined ? undefined : idOf(AgentKind, row);
		if (thing === undefined) throw new RoamRefused("The session has no agent");
		return thing;
	}

	async #agent(ctx: Ctx, session: SessionId) {
		return ctx.get(AgentKind.contract, { workspace: session, thing: await this.#agentThing(ctx, session) });
	}

	/** The model providers that come down to `workspace`, by id: their kind, and the name pi gives them. */
	async #providers(ctx: Ctx, workspace: WorkspaceId): Promise<Providers> {
		const { list } = await ctx.get(ThingsList, { workspace, kind: ModelProvider.name, from: "" });
		const { rows } = await until(list, () => true, ctx);
		const found = new Map<string, { kind: string; name: string }>();
		const taken = new Set<string>();
		for (const { thing, kind, name } of rows) {
			const short = kind === ClaudeModels.name ? CLAUDE_CODE : (kind.split(".").at(-1) ?? kind);
			// Two sign-ins with one provider are told apart by what their owner called them.
			const shown = taken.has(short) ? `${short}:${name.replace(/\s+/gu, "-")}` : short;
			taken.add(shown);
			found.set(thing, { kind, name: shown });
		}
		return found;
	}
}

/** The session isn't among those that can be opened. */
export class RoamGone extends RoamRefused {}

/** The server doesn't take the token (any more). */
class SignedOut extends RoamRefused {}

/** Model providers by Roam's id: each one's kind, and the name pi gives it. */
export type Providers = ReadonlyMap<string, { readonly kind: string; readonly name: string }>;

/**
 * `cwd` as Roam spells a folder, its links resolved. Refused if it's gone, as for a client still
 * running in a worktree that was removed: a session's folder is the one its owner is in, and
 * never another in its place (docs/principles.md, section 4).
 */
async function placed(cwd: string): Promise<string> {
	try {
		return await realpath(cwd);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		throw new RoamRefused(`no new session here: this folder is gone (${cwd})`, { cause: error });
	}
}

/** A failure as the caller sees it: `RoamRefused` when the server said no, itself when it may pass. */
function told(error: unknown): unknown {
	if (!isChordError(error)) return error;
	const passes = error.code === "unavailable" || error.code === "aborted" || error.code === "released";
	return passes ? error : new RoamRefused(error.message, { cause: error });
}

function marksOf(summary: Readonly<Record<string, unknown>> | null, marks: Readonly<Record<string, unknown>>) {
	const answeredAt = summary?.answeredAt;
	const readAt = marks[ReadAt.name];
	return {
		// 0 before the first.
		...(typeof answeredAt === "number" && answeredAt > 0 ? { answeredAt } : {}),
		...(typeof readAt === "number" ? { readAt } : {}),
	};
}

/** What a list says of the session a conversation is of, which its view doesn't. */
export type RoamMarks = Pick<RoamSession, "name" | "needsYou" | "readAt">;

/** A session's main conversation, held open: its view, what it's set to, and what a person does to it. */
export class RoamConversation {
	readonly session: SessionId;
	readonly #held: Held;
	readonly #changed: (conversation: RoamConversation) => void;
	/** Ends what follows the session. */
	readonly #following = new AbortController();
	#view: ConversationView | undefined;
	#ended: string | undefined;
	/** Whether its parent has listed it. */
	#listed: boolean = false;

	/** @internal */
	constructor(held: Held, changed: (conversation: RoamConversation) => void) {
		this.session = held.session;
		this.#held = held;
		this.#changed = changed;
	}

	/** Follow the session from now on, once its first view is here. @internal */
	async start(wait: Context): Promise<void> {
		const { conversation, agent, parent } = this.#held;
		await until(conversation.view, (view) => view !== null, wait);
		this.#look();
		const ctx = withAbortSignal(this.#following.signal, context);
		const follow = async <T>(source: NativeWatchable<T>) => {
			const watch = await source.watch(ctx);
			watch.start(async () => this.#look());
		};
		await Promise.all([
			follow(conversation.view),
			follow(conversation.state),
			follow(agent.model),
			follow(agent.location),
			follow(agent.settings),
			follow(parent.children),
		]);
	}

	/** Look at everything again, and tell of it. */
	#look(): void {
		if (this.#following.signal.aborted) return;
		const { conversation } = this.#held;
		const state = conversation.state.value;
		// A worker or a link that went away comes back by itself; an end, and a refusal, stay.
		if (state.kind === "ended") this.#ended = state.error.message;
		else if (state.kind === "failed" && state.cause.kind === "broken") this.#ended = state.cause.error.message;
		else {
			const view = conversation.view.value as ConversationView | null;
			if (view !== null) this.#view = shownView(view, this.#chosen());
			// Roam leaves an archived session's holders theirs, but takes nothing more from them.
			const here = this.#row() !== undefined;
			if (this.#listed && !here) this.#ended = "the session was archived, moved or deleted";
			this.#listed ||= here;
		}
		this.#changed(this);
	}

	/** Its view, as pier's client draws it. */
	get view(): ConversationView {
		if (this.#view === undefined) throw new Error("The session's view isn't here yet");
		return this.#view;
	}

	/** Why it can't be followed any more, once it can't: the session was archived, say. */
	get ended(): string | undefined {
		return this.#ended;
	}

	/** Its name, whether it waits for a person, and how far it's read. */
	get marks(): RoamMarks {
		const row = this.#row();
		if (row?.presence.kind !== "present") return { needsYou: false };
		const { readAt } = marksOf(row.presence.summary, row.presence.marks);
		return {
			...(row.name === UNNAMED ? {} : { name: row.name }),
			needsYou: row.presence.attention === "needs-you",
			...(readAt === undefined ? {} : { readAt }),
		};
	}

	#row() {
		return this.#held.parent.children.value.rows.find((each) => each.workspace === this.session);
	}

	/** The model it's set to run on next: its own, else the session's. */
	get model(): ModelChoice | null {
		return this.#own()?.model ?? this.#held.agent.model.value;
	}

	#own() {
		return this.#held.agent.settings.value.rows.find((each) => each.conversation === this.#held.key);
	}

	#chosen(): Chosen {
		const { model } = this;
		const location = this.#own()?.location ?? this.#held.agent.location.value;
		return {
			...(model === null ? {} : chosenModel(model, this.#held.providers.get(model.provider)?.name)),
			...(location === null ? {} : { cwd: location.folder }),
		};
	}

	/** Set the model it runs on from its next request. */
	async setModel(model: ModelChoice): Promise<void> {
		const agent = allowed(withTicks(this.#held.agent, "configure"));
		await this.#call((ctx) => agent.setModel({ conversation: this.#held.key, model }, ctx));
	}

	/** Send `text`. Sent again with the same `requestId`, as after a lost answer, it's taken once. */
	async send(text: string, whenBusy: "steer" | "followUp", requestId: string): Promise<void> {
		const conversation = allowed(withTicks(this.#held.conversation, "send"));
		await this.#call((ctx) => conversation.submit({ parts: [text], whenBusy, requestId }, ctx));
	}

	/** Stop the run. Roam withdraws what its owner had queued, and `takeReturned` gives it back. */
	async stop(): Promise<void> {
		const conversation = allowed(withTicks(this.#held.conversation, "stop"));
		try {
			// Answered once the run has stopped, which a tool's cleanup can delay.
			await conversation.abort(context);
		} catch (error) {
			throw told(error);
		}
	}

	/** Withdraw the queued messages, and return their words, oldest first. One the run took meanwhile stays sent. */
	async withdraw(): Promise<string[]> {
		const conversation = allowed(withTicks(this.#held.conversation, "send"));
		const queued = queuedByPeople(this.#held.conversation.view.value as ConversationView);
		const taken = await Promise.all(
			queued.map(async ({ item, said }) =>
				(await this.#call((ctx) => conversation.withdraw({ item }, ctx))) === "withdrawn" ? [said] : [],
			),
		);
		return taken.flat();
	}

	/** Take back what a Stop withdrew, oldest first: each message goes to one taker. */
	async takeReturned(): Promise<string[]> {
		const conversation = allowed(withTicks(this.#held.conversation, "send"));
		return this.#call(async (ctx) => {
			const watch = await conversation.returned.watch(ctx);
			try {
				const taken = await Promise.all(
					watch.value.map(async ({ item, said }) => ((await conversation.take({ item }, ctx)) ? [said] : [])),
				);
				return taken.flat();
			} finally {
				await watch.stop();
			}
		});
	}

	/** Summarize the earlier context. Settles once it's done, however long that takes; rejects if there's nothing to. */
	async compact(instructions: string | undefined): Promise<void> {
		const conversation = allowed(withTicks(this.#held.conversation, "configure"));
		try {
			await conversation.compact(instructions === undefined ? {} : { instructions }, context);
		} catch (error) {
			throw told(error);
		}
	}

	/** A page of its entries, for `ConversationTranscript`'s loader. */
	async entries(query: {
		readonly minEntryId?: EntryId;
		readonly maxEntryId?: EntryId;
		readonly order?: "ascending" | "descending";
		readonly limit: number;
	}): Promise<{ entries: EntryRecord[]; more: boolean }> {
		const { minEntryId, maxEntryId, order, limit } = query;
		const page = await this.#call((ctx) =>
			this.#held.conversation.entries(
				{
					...(minEntryId === undefined ? {} : { minEntry: minEntryId }),
					...(maxEntryId === undefined ? {} : { maxEntry: maxEntryId }),
					...(order === undefined ? {} : { order }),
					limit: Math.min(limit, PAGE_MAX),
				},
				ctx,
			),
		);
		const entries = (page.items as EntryRecord[]).map(shownEntry);
		// Roam gives every page newest last; Durable, whose loader this is, in the order asked for.
		return { entries: order === "descending" ? entries.reverse() : entries, more: page.more };
	}

	/** Let go of it: its worker stops by itself once nobody holds it and nothing runs. */
	close(): void {
		this.#following.abort();
		this.#held.release();
	}

	async #call<T>(run: (ctx: Context) => Promise<T>): Promise<T> {
		try {
			return await run(within(ANSWER_MS));
		} catch (error) {
			throw told(error);
		}
	}
}

/** The most entries Roam gives at once. */
const PAGE_MAX = 100;

interface Held {
	readonly session: SessionId;
	readonly key: ConversationKey;
	readonly conversation: WithTicks<typeof AgentConversation, ["read"]>;
	readonly agent: Reference<typeof AgentKind.contract>;
	readonly parent: Reference<typeof Workspace>;
	readonly providers: Providers;
	readonly release: () => void;
}

/** `model` as Durable's agent document has it, its provider by `name`. */
export function chosenModel(model: ModelChoice, name: string | undefined): Chosen {
	return { model: { provider: name ?? model.provider, modelId: model.model }, thinkingLevel: model.thinking };
}

function allowed<T>(held: T | undefined): T {
	if (held === undefined) throw new RoamRefused("Your role in this session doesn't allow that");
	return held;
}
