// What the terminal client needs of whatever holds its conversations: pier's daemon
// (`daemonBackend`, in client.ts), or Pi Roam (`RoamBackend`, in roam.ts). A connection
// speaks in the daemon's requests and events (protocol.ts), whether or not they go over a
// socket, so the client draws both alike.
import { setTimeout as sleep } from "node:timers/promises";
import type { ConversationId, ConversationView } from "@earendil-works/pi-durable";
import type { Event, Method, Methods } from "./protocol.ts";

/** The other side answered a request with an error, as opposed to the connection failing: trying again won't help. */
export class Refused extends Error {}

/** What a connection tells the client: the daemon's events, and what only Roam's says. */
export type ConnectionEvent =
	| Event
	/** The attached conversation's view, whole, after a change; `view` is its first. */
	| { event: "changed"; conversation: ConversationId; view: ConversationView }
	/** Something to say in the transcript: a failure that comes after its request's answer, say. */
	| { event: "notice"; conversation: ConversationId; text: string };

export interface Connection {
	readonly connected: boolean;
	/** Settles when the connection closes, from either side. */
	readonly closed: Promise<void>;
	request<M extends Method>(method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]>;
	onEvent(listener: (event: ConnectionEvent) => void): () => void;
	close(): void;
}

export interface Backend {
	/** What people call it: "the daemon". */
	readonly name: string;
	/** Whether its conversations have numbers people know them by. Without, a number only tells them apart here. */
	readonly numbered: boolean;
	/** The client's commands it can't do, and those it does differently, as their menu describes them. */
	readonly without: ReadonlySet<string>;
	readonly descriptions: Readonly<Record<string, string>>;
	/** Connect once: rejects with `Refused` when there's no point in trying again. */
	connect(): Promise<Connection>;
}

/** Connect, retrying while nothing answers, as while it restarts, until `signal` aborts or it's `Refused`. */
export async function whenUp<C>(
	connect: () => Promise<C>,
	options: { signal?: AbortSignal; firstDelayMs?: number; maxDelayMs?: number } = {},
): Promise<C> {
	const maxDelayMs = options.maxDelayMs ?? 2000;
	let delayMs = options.firstDelayMs ?? 250;
	for (;;) {
		options.signal?.throwIfAborted();
		try {
			// biome-ignore lint/performance/noAwaitInLoops: a retry, each try after the last
			return await connect();
		} catch (error) {
			if (error instanceof Refused) throw error;
		}
		await sleep(delayMs, undefined, { signal: options.signal });
		delayMs = Math.min(delayMs * 2, maxDelayMs);
	}
}
