// The daemon: one Durable Harness on one storage, serving every conversation to any
// number of clients over a Unix socket (see protocol.ts).
import { existsSync } from "node:fs";
import { chmod, mkdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { homedir, hostname } from "node:os";
import { dirname } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
	clampThinkingLevel,
	cleanupSessionResources,
	getSupportedThinkingLevels,
	type Models,
	type ModelThinkingLevel,
} from "@earendil-works/pi-ai";
import {
	AgentDoc,
	type Conversation,
	type ConversationId,
	type ConversationInit,
	type ConversationWatch,
	type Cursor,
	createRegistry,
	defineDoc,
	type EntryId,
	type Extension,
	Harness,
	InboxDoc,
	LiveDoc,
	type LiveState,
	ProviderDoc,
	type Report,
	type Storage,
	type TaskGraph,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { type RawData, type WebSocket, WebSocketServer } from "ws";
import { ConversationDirectories } from "../layer/claude-code.ts";
import {
	answeredAt,
	type ConversationMarks,
	ConversationMarksDoc,
	ConversationTools,
	cleanName,
	markDone,
	standingDone,
	stateOf,
} from "../layer/conversation.ts";
import { type EnvironmentOptions, ToolEnvironment } from "../layer/environment.ts";
import { createPrompt } from "../layer/prompt.ts";
import { createSkills } from "../layer/skills.ts";
import {
	type AttachTarget,
	type BlockedTask,
	type ConversationSummary,
	DAEMON_CLOSING,
	type Event,
	type Method,
	type Methods,
	type ModelSummary,
	PROTOCOL_VERSION,
	parseRequest,
	type Request,
	type Response,
} from "./protocol.ts";

/**
 * The numbers pier gives conversations, #1, #2, … on this host, by number. Durable's own
 * conversation ids come from one counter shared with every entry, task and document, so
 * the second conversation can be #47. A number is assigned in the commit that creates
 * its conversation.
 */
export const NumbersDoc = defineDoc<{ last: number; conversations: Record<string, number> }>({
	kind: "pier.numbers",
	version: 1,
	scope: "session",
	initial: () => ({ last: 0, conversations: {} }),
	// A base now and then, so a read replays a bounded number of changes.
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 64,
});

/**
 * Where a conversation was forked from, by pier's `fork`: the conversation, and the user
 * message the fork went back to before. Durable records a fork's parent too, but a fork
 * from before the first message is a new conversation Durable doesn't link to anything.
 */
export const ForkDoc = defineDoc<{ from?: ConversationId; before?: EntryId }>({
	kind: "pier.fork",
	version: 1,
	scope: "conversation",
	history: "latest",
	// A fork's own fork records its own parent, not its parent's.
	fork: "initial",
	initial: () => ({}),
	checkpointWhen: () => true,
});

export interface DaemonOptions {
	socketPath: string;
	storage: Storage;
	models: Models;
	/** What a new conversation runs with. */
	model: { provider: string; modelId: string };
	thinkingLevel?: ModelThinkingLevel;
	/**
	 * The most tool rounds one run takes (Durable's `maxTurns`), given to every conversation
	 * as it's opened that has no limit of its own yet; none when undefined.
	 */
	maxTurns?: number;
	/** Installed after the coding tools; default pier's prompt, and projects' skills only. */
	extensions?: readonly Extension[];
	/**
	 * What tool calls run with (`src/layer/environment.ts`), less the conversation's name,
	 * which the daemon gives as `<host>#<number>`. `login` is the login shell's environment.
	 */
	environment: Omit<EnvironmentOptions, "name" | "log">;
	/**
	 * How long a conversation is idle before its provider's per-session resources (such
	 * as pi-claude-code's warm Claude Code process) are released. Default 5 minutes.
	 */
	releaseAfterMs?: number;
	log?: (message: string) => void;
}

export interface Daemon {
	readonly harness: Harness;
	/** Settles when the Harness closes, by `close()` or after a storage failure. */
	readonly closed: Promise<void>;
	close(): Promise<void>;
}

const context: Context = BACKGROUND_CONTEXT;

export async function startDaemon(options: DaemonOptions): Promise<Daemon> {
	const log = options.log ?? (() => {});
	const model = options.model;
	if (options.models.getModel(model.provider, model.modelId) === undefined) {
		throw new Error(`No model ${model.provider}/${model.modelId}`);
	}
	// Before the Harness opens, so a second daemon gives up before it runs anything. The
	// storage it's given is open already, and opening a SQLite store migrates it: `pier
	// daemon` checks the socket before it opens one.
	await claimSocket(options.socketPath);
	const registry = createRegistry();
	// Durable's coding tools, with bash under the environment contract: a call gets only the
	// contract's variables, never the daemon's or a pane's.
	const host = hostname().split(".")[0] ?? "pier";
	const environment = new ToolEnvironment({
		...options.environment,
		name: async (conversationId, read, nameContext) => {
			const numbers = await read.snapshot(NumbersDoc, nameContext);
			const found = Object.entries(numbers?.conversations ?? {}).find(([, id]) => id === conversationId);
			return found === undefined ? undefined : `${host}#${found[0]}`;
		},
		log,
	});
	registry.install(environment.tools());
	log(`projects' environments: ${environment.projects.direnv ?? "no direnv, so none"}`);
	const credentials = options.environment.credentials;
	if (credentials !== undefined) {
		await credentials.start();
		for (const name of credentials.names) {
			const why = credentials.unavailable.get(name);
			log(`credential ${name}: ${why === undefined ? "ready" : `unavailable (${why})`}`);
		}
	}
	// pi-claude-code runs Claude Code in the directory this records for each conversation.
	registry.install(ConversationDirectories);
	// A conversation's name and done mark, which the model sets too, and its read mark.
	registry.install(ConversationTools);
	for (const extension of options.extensions ?? [createPrompt(), createSkills()]) registry.install(extension);
	registry.install(environment.section());

	const harness = await Harness.open(
		options.storage,
		{
			models: options.models,
			registry,
			// No `shellEnv`: bash's calls get their variables from the contract (above).
			env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? homedir() }),
			// A bash call batched with a write or edit runs after it, not beside it.
			settings: { toolExecution: "sequential" },
			onReport: (report) => log(reportLine(report)),
		},
		context,
	);

	// Release a conversation's provider resources once it has been idle a while. Durable
	// releases them only when the Harness closes, where pi does when a session ends
	// (README, "Claude, through Claude Code"). Workaround: an idle release in Durable (it
	// already has `settings.contextRetentionMs` for idle contexts) would replace this.
	const releaseAfterMs = options.releaseAfterMs ?? 5 * 60_000;
	const releases = new Map<ConversationId, NodeJS.Timeout>();
	const release = async (conversationId: ConversationId) => {
		releases.delete(conversationId);
		const live = await harness.snapshot(LiveDoc, conversationId, context);
		if (live?.run !== undefined) return;
		const provider = await harness.snapshot(ProviderDoc, conversationId, context);
		if (provider === undefined) return;
		log(`releasing provider resources of conversation ${conversationId}`);
		cleanupSessionResources(provider.sessionId);
	};
	const marks = new MarksFeed();
	const runs = harness.observeCommits({
		advance: (publication) => {
			for (const change of publication.changes) {
				if (change.type !== "document") continue;
				const conversationId = change.conversationId;
				if (conversationId === undefined) continue;
				if (change.record.kind === ConversationMarksDoc.definition.kind && change.kind === "change") {
					marks.changed(conversationId, change.value as ConversationMarks);
					continue;
				}
				if (change.record.kind !== LiveDoc.definition.kind) continue;
				const running = change.kind === "change" && (change.value as LiveState).run !== undefined;
				clearTimeout(releases.get(conversationId));
				releases.delete(conversationId);
				if (!running)
					releases.set(
						conversationId,
						setTimeout(() => void release(conversationId), releaseAfterMs),
					);
			}
		},
		end: () => {},
	});
	// Durable's task graph says which tasks it can't run, and follows the registry: a task
	// can be blocked at open (written by a newer Durable) or at any time after.
	const blocked = new BlockedTasks(log);
	const graph = await harness.watchTaskGraph(context);
	blocked.update(graph.value);
	graph.start(async (call) => {
		if (call.kind === "value") blocked.update(call.value);
	});
	harness.resume();

	const conversations = new ConversationAccess(harness, options, blocked, marks);
	await conversations.numberAll();
	const connections = new Set<Connection>();
	const server = createServer((_request, response) => {
		response.writeHead(426, { "content-type": "text/plain" });
		response.end("pier speaks WebSocket\n");
	});
	const sockets = new WebSocketServer({ server, maxPayload: 64 * 1024 * 1024 });
	sockets.on("connection", (socket) => {
		const connection = new Connection(socket, conversations, log);
		connections.add(connection);
		socket.on("close", () => {
			connections.delete(connection);
			void connection.detach();
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(options.socketPath, () => resolve());
	});
	await chmod(options.socketPath, 0o600);
	log(`listening on ${options.socketPath}`);

	let closing: Promise<void> | undefined;
	const close = () => {
		closing ??= (async () => {
			for (const timer of releases.values()) clearTimeout(timer);
			releases.clear();
			runs.detach();
			await graph.stop();
			await Promise.all([...connections].map((connection) => connection.end(DAEMON_CLOSING)));
			for (const socket of sockets.clients) socket.close(1001, "closing");
			await new Promise<void>((resolve) => sockets.close(() => resolve()));
			await new Promise<void>((resolve) => server.close(() => resolve()));
			await harness.close(context);
			await options.environment.credentials?.close();
			await rm(options.socketPath, { force: true });
		})();
		return closing;
	};
	const closed = harness.closed.then(async (end) => {
		if (end.kind === "failed") {
			log(`the Harness failed: ${String(end.error)}`);
			await close();
		}
	});
	return { harness, closed, close };
}

/** Take the socket path: refuse one a live daemon answers on, clear a stale one. */
async function claimSocket(path: string): Promise<void> {
	// A directory this creates is private; an existing one is left as it is (it may be
	// /tmp). The socket itself is made 0600 once it exists.
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	if (!existsSync(path)) return;
	if (await daemonAnswers(path)) throw new Error(`A pier daemon is already listening on ${path}`);
	await rm(path, { force: true });
}

/** Whether a daemon answers on the socket at `path`. */
export async function daemonAnswers(path: string): Promise<boolean> {
	if (!existsSync(path)) return false;
	return new Promise<boolean>((resolve) => {
		const probe = connect(path);
		probe.once("connect", () => {
			probe.destroy();
			resolve(true);
		});
		probe.once("error", () => resolve(false));
	});
}

/** Each conversation's tasks that Durable can't run, from its task graph, for clients to show. */
class BlockedTasks {
	readonly #by = new Map<ConversationId, readonly BlockedTask[]>();
	readonly #listeners = new Set<(conversation: ConversationId) => void>();
	readonly #log: (message: string) => void;

	constructor(log: (message: string) => void) {
		this.#log = log;
	}

	of(conversation: ConversationId): readonly BlockedTask[] {
		return this.#by.get(conversation) ?? [];
	}

	/** Call `listener` with each conversation whose blocked tasks change, until the returned function. */
	subscribe(listener: (conversation: ConversationId) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	update(graph: TaskGraph): void {
		const next = new Map<ConversationId, BlockedTask[]>();
		for (const node of Object.values(graph.tasks)) {
			if (node.blocked === undefined) continue;
			const tasks = next.get(node.conversationId) ?? [];
			tasks.push({ id: node.id, kind: node.kind, reason: node.blocked, background: node.background });
			next.set(node.conversationId, tasks);
		}
		const changed = new Set([...this.#by.keys(), ...next.keys()]);
		for (const conversation of changed) {
			const before = this.of(conversation);
			const after = next.get(conversation) ?? [];
			if (JSON.stringify(before) === JSON.stringify(after)) changed.delete(conversation);
			else this.#logChange(conversation, before, after);
		}
		this.#by.clear();
		for (const [conversation, tasks] of next) this.#by.set(conversation, tasks);
		for (const conversation of changed) for (const listener of this.#listeners) listener(conversation);
	}

	#logChange(conversation: ConversationId, before: readonly BlockedTask[], after: readonly BlockedTask[]): void {
		const ids = new Set(before.map((task) => task.id));
		for (const task of after) {
			if (!ids.has(task.id)) {
				const background = task.background ? "background " : "";
				this.#log(
					`${background}task ${task.id} (${task.kind}) of conversation ${conversation} is blocked: ${task.reason}`,
				);
			}
		}
		const still = new Set(after.map((task) => task.id));
		for (const task of before) {
			if (!still.has(task.id))
				this.#log(`task ${task.id} (${task.kind}) of conversation ${conversation} is no longer blocked`);
		}
	}
}

/** Each change to a conversation's marks (`ConversationMarksDoc`), for the clients attached to it. */
class MarksFeed {
	readonly #listeners = new Set<(conversation: ConversationId, marks: ConversationMarks) => void>();

	subscribe(listener: (conversation: ConversationId, marks: ConversationMarks) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	changed(conversation: ConversationId, marks: ConversationMarks): void {
		for (const listener of this.#listeners) listener(conversation, marks);
	}
}

/** Finding, opening and listing conversations. */
class ConversationAccess {
	readonly harness: Harness;
	readonly blocked: BlockedTasks;
	readonly marks: MarksFeed;
	readonly #options: DaemonOptions;
	/** How many clients hold each conversation: from `open` until they `let go` of it. */
	readonly #held = new Map<ConversationId, number>();

	constructor(harness: Harness, options: DaemonOptions, blocked: BlockedTasks, marks: MarksFeed) {
		this.harness = harness;
		this.blocked = blocked;
		this.marks = marks;
		this.#options = options;
	}

	/** `conversation`'s marks: its name, done mark and read mark. */
	async marksOf(conversation: ConversationId): Promise<ConversationMarks> {
		return (await this.harness.snapshot(ConversationMarksDoc, conversation, context)) ?? {};
	}

	/**
	 * `marks` as a client is told them: without a done mark a message sent since undid.
	 * The client undoes it too when it sees one sent, but its window may not reach back.
	 */
	async resolved(conversation: Conversation, marks: ConversationMarks): Promise<ConversationMarks> {
		if (marks.done === undefined) return marks;
		if (standingDone(marks, await newestUserAfter(conversation, marks.done.at)) !== undefined) return marks;
		const { done: _done, ...rest } = marks;
		return rest;
	}

	/** Raise `conversation`'s read mark to `answeredAt`, the newest answer a client showed; it never falls. */
	async read(conversation: Conversation, shown: number): Promise<void> {
		if (((await this.marksOf(conversation.id)).readAt ?? -1) >= shown) return;
		await conversation.commit(async (tx) => {
			const marks = await tx.doc(ConversationMarksDoc, conversation.id);
			if ((marks.readAt ?? -1) < shown) marks.readAt = shown;
		}, context);
	}

	/** The user marks `conversation` done, at its newest entry; false if nothing was ever sent in it. */
	async done(conversation: Conversation): Promise<boolean> {
		return conversation.commit((tx) => markDone(tx, conversation.id, "user"), context);
	}

	/** The user names `conversation`; with no name, the user's name is cleared, and the model may name it again. */
	async name(conversation: Conversation, name: string | undefined): Promise<string | undefined> {
		const cleaned = name === undefined ? "" : cleanName(name);
		await conversation.commit(async (tx) => {
			const marks = await tx.doc(ConversationMarksDoc, conversation.id);
			if (cleaned !== "") {
				marks.name = cleaned;
				marks.nameBy = "user";
			} else if (marks.nameBy === "user") {
				delete marks.name;
				delete marks.nameBy;
			}
		}, context);
		return cleaned === "" ? undefined : cleaned;
	}

	/** The first user message of `conversation`, cut short: what it's called until it's named. */
	async titleOf(conversation: Conversation): Promise<string | undefined> {
		const first = (await conversation.entries({ order: "ascending" }, 8, undefined, context)).items.find(
			(entry) => entry.kind === "pi.user",
		);
		const message = first?.model?.[0];
		return message?.role === "user" ? oneLine(textOf(message.content)) : undefined;
	}

	get models(): Models {
		return this.#options.models;
	}

	/**
	 * Open `target` for a client, which holds it until it calls `letGo`. A new conversation
	 * is an empty one in `cwd` that no other client holds, if there is one, rather than
	 * another; `current` is the one the client holds now, which counts as not held.
	 */
	async open(
		target: AttachTarget,
		cwd: string,
		current?: ConversationId,
	): Promise<{ conversation: Conversation; number: number; created: boolean }> {
		const opened = await this.#open(target, cwd, current);
		// An empty conversation reused is held already, from before it was configured.
		if (!opened.held) this.#hold(opened.conversation.id);
		await this.#limitTurns(opened.conversation);
		return { conversation: opened.conversation, number: opened.number, created: opened.created };
	}

	/**
	 * Give `conversation` the daemon's turn limit, unless it has one: a new one, one from
	 * before pier set limits, a fork (which inherits its parent's). Set as it's opened, so
	 * it reaches every conversation that runs again; one set otherwise stays as it is.
	 */
	async #limitTurns(conversation: Conversation): Promise<void> {
		const maxTurns = this.#options.maxTurns;
		if (maxTurns === undefined) return;
		const agent = await this.harness.snapshot(AgentDoc, conversation.id, context);
		if (agent?.maxTurns !== undefined) return;
		await conversation.configure({ maxTurns }, context);
	}

	/** A client no longer holds `conversation`, which it opened. */
	letGo(conversation: ConversationId): void {
		const count = (this.#held.get(conversation) ?? 0) - 1;
		if (count > 0) this.#held.set(conversation, count);
		else this.#held.delete(conversation);
	}

	#hold(conversation: ConversationId): void {
		this.#held.set(conversation, (this.#held.get(conversation) ?? 0) + 1);
	}

	async #open(
		target: AttachTarget,
		cwd: string,
		current?: ConversationId,
	): Promise<{ conversation: Conversation; number: number; created: boolean; held?: boolean }> {
		if (target.kind === "id" || target.kind === "number") {
			const numbers = await this.#numbers();
			const id =
				target.kind === "id" ? target.id : (numbers.conversations[target.number] as ConversationId | undefined);
			const number = target.kind === "number" ? target.number : this.#numberOf(numbers, target.id);
			const conversation = id === undefined ? undefined : await this.harness.conversation(id, context);
			if (conversation === undefined || number === undefined) {
				throw new Error(`No conversation ${target.kind === "number" ? `#${target.number}` : target.id}`);
			}
			return { conversation, number, created: false };
		}
		if (target.kind === "continue") {
			// An empty one too: left before the first message, it's where to pick up.
			const newest = (await this.list({ cwd, limit: 1 }, { empty: true }))[0];
			if (newest !== undefined) return this.#open({ kind: "id", id: newest.id }, cwd);
		}
		// A client may outlive its directory, a worktree since removed. No other stands in for it.
		if (!existsSync(cwd)) throw new Error(`no new conversation here: this directory is gone (${cwd})`);
		const empty = await this.#reuseEmpty(cwd, current);
		if (empty !== undefined) return { ...empty, created: true, held: true };
		let number = 0;
		const conversation = await this.harness.createConversation(
			{
				ownership: { kind: "ownerless" },
				agent: {
					model: this.#options.model,
					...(this.#options.thinkingLevel === undefined ? {} : { thinkingLevel: this.#options.thinkingLevel }),
					cwd,
				},
				init: async (tx, id) => {
					number = assign(await tx.doc(NumbersDoc), id);
				},
			},
			context,
		);
		return { conversation, number, created: true };
	}

	/**
	 * The newest conversation in `cwd` with nothing in it, which no client holds, made new
	 * again with the model and thinking level a new one gets; held, for the client to open.
	 * Opening pier and leaving before the first message then leaves one empty conversation
	 * behind, not one each time. A fork from before the first message is empty too, but
	 * isn't reused: its client attaches to it after `fork` returns.
	 */
	async #reuseEmpty(
		cwd: string,
		current: ConversationId | undefined,
	): Promise<{ conversation: Conversation; number: number } | undefined> {
		const heldByOthers = (id: ConversationId) => (this.#held.get(id) ?? 0) > (id === current ? 1 : 0);
		const records = await this.harness.commit((tx) => tx.scanConversations({ order: "descending" }, 500), context);
		const numbers = await this.#numbers();
		for (const record of records.items) {
			if (record.owner !== undefined || heldByOthers(record.id)) continue;
			const number = this.#numberOf(numbers, record.id);
			if (number === undefined) continue;
			// One at a time, as in `list`; the newest empty one usually comes early.
			// biome-ignore lint/performance/noAwaitInLoops: synchronous storage (see `list`)
			const agent = await this.harness.snapshot(AgentDoc, record.id, context);
			if (agent?.cwd !== cwd) continue;
			const conversation = await this.harness.conversation(record.id, context);
			if (conversation === undefined || !(await isEmpty(this.harness, conversation))) continue;
			if ((await this.harness.snapshot(ForkDoc, record.id, context))?.from !== undefined) continue;
			// Another client may have taken it while this looked; from here to holding it, nothing awaits.
			if (heldByOthers(record.id)) continue;
			this.#hold(record.id);
			try {
				await conversation.configure(
					{ model: { ...this.#options.model }, thinkingLevel: this.#options.thinkingLevel ?? null },
					context,
				);
			} catch (error) {
				this.letGo(record.id);
				throw error;
			}
			return { conversation, number };
		}
		return undefined;
	}

	/**
	 * A new conversation whose history is `conversation`'s up to just before its user message
	 * `before`, numbered as any other. Durable forks *at* an entry, the last one the fork
	 * keeps, so this forks at the entry before; before the first message there's none, and
	 * the result is a new conversation with the same model, thinking level and directory.
	 */
	async fork(conversation: Conversation, before: EntryId): Promise<number> {
		const message = (await conversation.entries({ minEntryId: before, maxEntryId: before }, 1, undefined, context))
			.items[0];
		if (message?.kind !== "pi.user") throw new Error("Forks start at one of your messages");
		const previous = (await conversation.entries({ maxEntryId: (before - 1) as EntryId }, 1, undefined, context))
			.items[0];
		let number = 0;
		const init: ConversationInit = async (tx, id) => {
			number = assign(await tx.doc(NumbersDoc), id);
			const fork = await tx.doc(ForkDoc, id);
			fork.from = conversation.id;
			fork.before = before;
		};
		if (previous === undefined) {
			const agent = await this.harness.snapshot(AgentDoc, conversation.id, context);
			await this.harness.createConversation(
				{
					ownership: { kind: "ownerless" },
					agent: {
						...(agent?.model === undefined ? {} : { model: agent.model }),
						...(agent?.thinkingLevel === undefined ? {} : { thinkingLevel: agent.thinkingLevel }),
						...(agent?.cwd === undefined ? {} : { cwd: agent.cwd }),
					},
					init,
				},
				context,
			);
		} else {
			await conversation.fork(previous.id, { ownership: { kind: "ownerless" }, init }, context);
		}
		return number;
	}

	/**
	 * Withdraw `conversation`'s queued messages, steering and follow-ups, and return the text
	 * of those withdrawn, oldest first. One a run took in meanwhile isn't withdrawn, and
	 * isn't returned.
	 */
	async dequeue(conversation: Conversation): Promise<string[]> {
		const inbox = await this.harness.snapshot(InboxDoc, conversation.id, context);
		const texts: string[] = [];
		for (const item of inbox?.items ?? []) {
			if (item.mode === "write") continue;
			// biome-ignore lint/performance/noAwaitInLoops: oldest first, a handful at most, on synchronous storage (see `list`)
			const submission = await this.harness.submission(item.id, context);
			if ((await submission?.abort(context)) !== "aborted") continue;
			const text = textOf(item.content as string | readonly { type: string; text?: string }[]);
			if (text.trim() !== "") texts.push(text);
		}
		return texts;
	}

	/** The models the daemon can run, for the client's pickers. */
	async availableModels(): Promise<ModelSummary[]> {
		const models = await this.models.getAvailable();
		return models.map((model) => ({
			provider: model.provider,
			id: model.id,
			...(model.name === undefined || model.name === model.id ? {} : { name: model.name }),
			...(model.label === undefined ? {} : { label: model.label }),
			...(model.rank === undefined ? {} : { rank: model.rank }),
			thinkingLevels: getSupportedThinkingLevels(model),
		}));
	}

	/**
	 * Change `conversation`'s model or thinking level. The thinking level is clamped to what
	 * the model (the new one, if it changes) supports, as pi clamps it.
	 */
	async configure(
		conversation: Conversation,
		change: Methods["configure"]["params"],
	): Promise<Methods["configure"]["result"]> {
		const agent = await this.harness.snapshot(AgentDoc, conversation.id, context);
		const ref = change.model ?? agent?.model ?? this.#options.model;
		const model = this.models.getModel(ref.provider, ref.modelId);
		if (change.model !== undefined && model === undefined) {
			throw new Error(`No model ${change.model.provider}/${change.model.modelId}`);
		}
		const requested = change.thinkingLevel ?? agent?.thinkingLevel ?? this.#options.thinkingLevel;
		const thinkingLevel =
			requested === undefined || model === undefined ? requested : clampThinkingLevel(model, requested);
		await conversation.configure(
			{
				...(change.model === undefined ? {} : { model: { ...change.model } }),
				...(thinkingLevel === undefined ||
				(change.thinkingLevel === undefined && thinkingLevel === agent?.thinkingLevel)
					? {}
					: { thinkingLevel }),
			},
			context,
		);
		return thinkingLevel === undefined ? {} : { thinkingLevel };
	}

	/** Number the top-level conversations that have no number yet, oldest first: those of a store from before numbers. */
	async numberAll(): Promise<void> {
		await this.harness.commit(async (tx) => {
			const numbers = await tx.doc(NumbersDoc);
			const numbered = new Set(Object.values(numbers.conversations));
			const records = await tx.scanConversations({ order: "ascending" }, 10_000);
			for (const record of records.items) {
				if (record.owner === undefined && !numbered.has(record.id)) assign(numbers, record.id);
			}
		}, context);
	}

	async #numbers(): Promise<Readonly<{ last: number; conversations: Record<string, number> }>> {
		return (await this.harness.snapshot(NumbersDoc, context)) ?? NumbersDoc.definition.initial();
	}

	#numberOf(numbers: { conversations: Record<string, number> }, id: ConversationId): number | undefined {
		const found = Object.entries(numbers.conversations).find(([, conversation]) => conversation === id);
		return found === undefined ? undefined : Number(found[0]);
	}

	/** Top-level conversations with something in them (or `empty` too), most recently active first. */
	async list(
		filter: { cwd?: string; limit?: number },
		include: { empty?: boolean } = {},
	): Promise<ConversationSummary[]> {
		const records = await this.harness.commit((tx) => tx.scanConversations({ order: "descending" }, 500), context);
		const numbers = await this.#numbers();
		const byId = new Map(Object.entries(numbers.conversations).map(([number, id]) => [id, Number(number)]));
		const found: (ConversationSummary & { activity: number })[] = [];
		for (const record of records.items) {
			// Subagents' conversations belong to their task, not to a person, and have no number.
			const number = byId.get(record.id);
			if (record.owner !== undefined || number === undefined) continue;
			// One at a time. The storage answers synchronously, so in parallel there's nothing to
			// overlap: 500 conversations listed in 27 ms that way, 25 ms like this.
			// biome-ignore lint/performance/noAwaitInLoops: measured no faster in parallel (above)
			const agent = await this.harness.snapshot(AgentDoc, record.id, context);
			if (filter.cwd !== undefined && agent?.cwd !== filter.cwd) continue;
			const conversation = await this.harness.conversation(record.id, context);
			if (conversation === undefined) continue;
			// Opened and left before the first message: nothing to go back to.
			if (include.empty !== true && (await isEmpty(this.harness, conversation))) continue;
			const recent = (await conversation.entries({}, 50, undefined, context)).items;
			const newest = recent[0];
			const text = await this.titleOf(conversation);
			const live = await this.harness.snapshot(LiveDoc, record.id, context);
			const marks = await this.marksOf(record.id);
			const done =
				marks.done === undefined ? undefined : standingDone(marks, await newestUserAfter(conversation, marks.done.at));
			const busy = live?.run !== undefined;
			// A blocked background task doesn't hold the conversation, so it isn't stuck.
			const blocked = this.blocked.of(record.id).some((task) => !task.background);
			const state = stateOf({
				blocked,
				working: busy,
				answeredAt: answeredAt(recent),
				readAt: marks.readAt,
				done: done !== undefined,
			});
			// pier's record of the fork first: Durable has none for a fork from before the first message.
			const fork = await this.harness.snapshot(ForkDoc, record.id, context);
			const from = fork?.from ?? record.parent?.conversationId;
			const parent = from === undefined ? undefined : byId.get(from);
			// A fork's own messages, after those it shares with its parent: what sets it apart.
			const own =
				record.parent === undefined && fork?.from === undefined
					? undefined
					: await ownMessages(conversation, record.id);
			const newestText = await newestMessage(conversation);
			found.push({
				id: record.id,
				number,
				...(parent === undefined ? {} : { parent: { number: parent } }),
				...(own?.first === undefined ? {} : { branch: oneLine(own.first) }),
				...(newestText === undefined ? {} : { latest: oneLine(newestText.text), active: newestText.timestamp }),
				...(own === undefined ? {} : { ownMessages: own.count }),
				...(agent?.cwd === undefined ? {} : { cwd: agent.cwd }),
				...(text === undefined ? {} : { title: text }),
				...(marks.name === undefined ? {} : { name: marks.name }),
				busy,
				...(blocked ? { blocked: true } : {}),
				...(state === undefined ? {} : { state }),
				...(done === undefined
					? {}
					: { done: { by: done.by, ...(done.reason === undefined ? {} : { reason: done.reason }) } }),
				activity: Number(newest?.id ?? record.id),
			});
		}
		found.sort((a, b) => b.activity - a.activity);
		return found.slice(0, filter.limit ?? 50).map(({ activity: _activity, ...summary }) => summary);
	}
}

/** Give conversation `id` the next number. */
function assign(numbers: { last: number; conversations: Record<string, number> }, id: ConversationId): number {
	numbers.last += 1;
	numbers.conversations[numbers.last] = id;
	return numbers.last;
}

/** One client connection, attached to at most one conversation at a time. */
class Connection {
	#attached: { conversation: Conversation; watch: ConversationWatch; unfollow: () => void } | undefined;
	readonly #socket: WebSocket;
	readonly #conversations: ConversationAccess;
	readonly #log: (message: string) => void;

	constructor(socket: WebSocket, conversations: ConversationAccess, log: (message: string) => void) {
		this.#socket = socket;
		this.#conversations = conversations;
		this.#log = log;
		socket.on("message", (data) => void this.#receive(data));
	}

	async #receive(data: RawData): Promise<void> {
		let message: unknown;
		try {
			message = JSON.parse(data.toString());
		} catch {
			this.#send({ id: -1, error: { message: "Not JSON" } });
			return;
		}
		const parsed = parseRequest(message);
		if ("error" in parsed) {
			this.#send({ id: parsed.id, error: { message: parsed.error } });
			return;
		}
		const { request } = parsed;
		try {
			const result = await this.#handle(request);
			this.#send({ id: request.id, result });
		} catch (error) {
			this.#send({ id: request.id, error: { message: error instanceof Error ? error.message : String(error) } });
		}
	}

	async #handle(request: Request): Promise<Methods[Method]["result"]> {
		switch (request.method) {
			case "hello":
				if (request.params.version !== PROTOCOL_VERSION) {
					throw new Error(`Protocol ${request.params.version} isn't ${PROTOCOL_VERSION}: update pier`);
				}
				return { version: PROTOCOL_VERSION, pid: process.pid };
			case "attach":
				return this.#attach(request.params);
			case "detach":
				await this.detach();
				return {};
			case "list":
				return { conversations: await this.#conversations.list(request.params) };
			case "model": {
				const { provider, modelId } = request.params;
				const contextWindow = this.#conversations.models.getModel(provider, modelId)?.contextWindow;
				return contextWindow === undefined ? {} : { contextWindow };
			}
			case "submit": {
				const { text, whenBusy } = request.params;
				const submission = await this.#conversation().submit(
					{ type: "input", content: text, ...(whenBusy === undefined ? {} : { whenBusy }) },
					context,
				);
				return { submission: submission.id };
			}
			case "dequeue":
				return { texts: await this.#conversations.dequeue(this.#conversation()) };
			case "abort":
				// It ends an ordinary blocked task too: Durable orphans an aborted task it can't run.
				await this.#conversation().abort(context);
				return {};
			case "compact":
				return { task: await this.#conversation().compact(request.params.instructions, context) };
			case "configure":
				return this.#conversations.configure(this.#conversation(), request.params);
			case "models":
				return { models: await this.#conversations.availableModels() };
			case "fork":
				return { number: await this.#conversations.fork(this.#conversation(), request.params.before) };
			case "read":
				await this.#conversations.read(this.#conversation(), request.params.answeredAt);
				return {};
			case "done":
				return { marked: await this.#conversations.done(this.#conversation()) };
			case "name": {
				const name = await this.#conversations.name(this.#conversation(), request.params.name);
				return name === undefined ? {} : { name };
			}
			case "entries": {
				const { limit, ...query } = request.params;
				const page = await this.#conversation().entries(query, Math.min(limit, 500), undefined, context);
				return { entries: [...page.items], ...(page.next === undefined ? {} : { next: page.next }) };
			}
		}
	}

	async #attach(params: Methods["attach"]["params"]): Promise<Methods["attach"]["result"]> {
		// Opened before the old view is let go, so a target that isn't there leaves it attached.
		const { conversation, number, created } = await this.#conversations.open(
			params.target,
			params.cwd,
			this.#attached?.conversation.id,
		);
		let watch: ConversationWatch;
		try {
			await this.detach();
			watch = await conversation.watch(context, params.window);
		} catch (error) {
			this.#conversations.letGo(conversation.id);
			throw error;
		}
		const sendBlocked = () =>
			this.#send({
				event: "blocked",
				conversation: conversation.id,
				tasks: this.#conversations.blocked.of(conversation.id),
			});
		const unfollowBlocked = this.#conversations.blocked.subscribe((changed) => {
			if (changed === conversation.id && this.#attached?.watch === watch) sendBlocked();
		});
		// Durable's view holds only its own documents, so pier's marks come beside it.
		const sendMarks = async (marks: ConversationMarks) => {
			const resolved = await this.#conversations.resolved(conversation, marks);
			if (this.#attached?.watch === watch)
				this.#send({ event: "marks", conversation: conversation.id, marks: resolved });
		};
		const unfollowMarks = this.#conversations.marks.subscribe((changed, marks) => {
			if (changed === conversation.id) void sendMarks(marks).catch(() => {});
		});
		const unfollow = () => {
			unfollowBlocked();
			unfollowMarks();
		};
		this.#attached = { conversation, watch, unfollow };
		this.#send({ event: "view", conversation: conversation.id, view: watch.value });
		// After the view: the client follows a conversation from its view on.
		sendBlocked();
		await sendMarks(await this.#conversations.marksOf(conversation.id));
		watch.start(async (call) => {
			if (call.kind === "value" && call.ops.length > 0) {
				this.#send({ event: "ops", conversation: conversation.id, ops: call.ops });
			}
		});
		void watch.closed.then((end) => {
			if (this.#attached?.watch !== watch || end.kind === "stopped") return;
			this.#log(`watch of conversation ${conversation.id} ended: ${end.kind}`);
			this.#send({ event: "ended", conversation: conversation.id, reason: end.kind });
		});
		const title = await this.#conversations.titleOf(conversation);
		return { conversation: conversation.id, number, created, ...(title === undefined ? {} : { title }) };
	}

	#conversation(): Conversation {
		if (this.#attached === undefined) throw new Error("Not attached to a conversation");
		return this.#attached.conversation;
	}

	async detach(): Promise<void> {
		const attached = this.#attached;
		this.#attached = undefined;
		if (attached !== undefined) this.#conversations.letGo(attached.conversation.id);
		attached?.unfollow();
		await attached?.watch.stop();
	}

	/** Tell the client its view ends, and stop following it. */
	async end(reason: string): Promise<void> {
		const attached = this.#attached;
		if (attached !== undefined) this.#send({ event: "ended", conversation: attached.conversation.id, reason });
		await this.detach();
	}

	#send(message: Response | Event): void {
		if (this.#socket.readyState === this.#socket.OPEN) this.#socket.send(JSON.stringify(message));
	}
}

/** A message on one line, cut short, for a listing. */
/**
 * A Durable report, as the daemon logs it: its kind, then what it's about, then the error.
 * A task that crashes ended (`task_interrupted`) names its conversation, its task, why
 * (`restart_limit`: cut off `settings.restartLimit` times in a row; `interrupted`: the
 * host kept stopping while the model answered) and its restarts, so a crash loop shows in
 * the journal by conversation.
 */
export function reportLine(report: Report): string {
	const about =
		report.kind === "task_interrupted"
			? ` conversation ${report.task.conversationId}, task ${report.task.id} (${report.task.kind}), ${report.reason} after ${report.restarts} restart${report.restarts === 1 ? "" : "s"}`
			: "";
	return `report ${report.kind}${about}: ${String(report.error)}`;
}

function oneLine(text: string): string {
	return text.replace(/\s+/gu, " ").trim().slice(0, 80);
}

/**
 * The user messages a fork has of its own, after those it shares with its parent: its
 * first, and how many. Ids come from one counter, so its own entries are those after its id.
 */
async function ownMessages(conversation: Conversation, id: ConversationId): Promise<{ first?: string; count: number }> {
	const page = await conversation.entries(
		{ minEntryId: id as unknown as EntryId, order: "ascending" },
		500,
		undefined,
		context,
	);
	const texts = page.items.flatMap((entry) => {
		const message = entry.kind === "pi.user" ? entry.model?.[0] : undefined;
		return message?.role === "user" ? [textOf(message.content)] : [];
	});
	return { ...(texts[0] === undefined ? {} : { first: texts[0] }), count: texts.length };
}

/**
 * Whether nothing was ever sent or run in `conversation`. Durable writes no entry until
 * the first message, which it stores as it accepts it, and changing the model writes none
 * and starts no task. A task without an entry is unusual (a test makes one), but it's
 * work, so its conversation isn't empty.
 */
async function isEmpty(harness: Harness, conversation: Conversation): Promise<boolean> {
	if ((await conversation.entries({}, 1, undefined, context)).items.length > 0) return false;
	const tasks = await harness.commit((tx) => tx.scanTasks({ conversationId: conversation.id }, 1), context);
	return tasks.items.length === 0;
}

/** The newest user message after entry `after`, if one was sent since. */
async function newestUserAfter(conversation: Conversation, after: EntryId): Promise<EntryId | undefined> {
	let cursor: Cursor | undefined;
	for (;;) {
		// biome-ignore lint/performance/noAwaitInLoops: page after page, newest first, until a user message
		const page = await conversation.entries({ minEntryId: (after + 1) as EntryId }, 100, cursor, context);
		const found = page.items.find((entry) => entry.kind === "pi.user");
		if (found !== undefined) return found.id;
		if (page.next === undefined) return undefined;
		cursor = page.next;
	}
}

/** The newest user message, and when the newest message of any kind was sent. */
async function newestMessage(conversation: Conversation): Promise<{ text: string; timestamp?: number } | undefined> {
	const page = await conversation.entries({}, 30, undefined, context);
	const timestamp = page.items.map((entry) => entry.model?.[0]?.timestamp).find((time) => typeof time === "number");
	for (const entry of page.items) {
		const message = entry.kind === "pi.user" ? entry.model?.[0] : undefined;
		if (message?.role === "user")
			return { text: textOf(message.content), ...(timestamp === undefined ? {} : { timestamp }) };
	}
	return undefined;
}

function textOf(content: string | readonly { type: string; text?: string }[]): string {
	if (typeof content === "string") return content;
	return content.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");
}
