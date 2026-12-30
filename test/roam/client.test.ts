// The terminal client's Roam side in a real Roam server with real session workers, with the
// Claude Code plugin and its stand-in for the model: what the client asks for, and what it's
// told. `npm run test:roam`, as it needs Roam's own test runner.
import assert from "node:assert/strict";
import { chmod, cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { connect as connectTo, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { TranscriptView } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT as context, type FolderPath } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { AttachedConversation } from "../../src/host/client.ts";
import type { ConnectionEvent } from "../../src/host/connection.ts";
import type { ConversationSummary } from "../../src/host/protocol.ts";
import { levelOf, RoamBackend, type RoamConnection } from "../../src/host/roam.ts";
import { RoamClient } from "../../src/layer/roam/client.ts";

const PLUGIN = resolve(import.meta.dirname, "..", "..", "roam", "claude-code");
const DEFAULTS = {
	kinds: {
		"pi.sessions.defaults": {
			value: {
				model: {
					provider: { thing: "pier.claude-code.models" },
					model: "claude-opus-5-6",
					thinking: "high",
				},
			},
		},
	},
};

const temporary = process.env.TMPDIR;
let dir: string;
let project: FolderPath;
let server: TestServer;
let owner: PagePerson;
let proxy: LossyProxy;
let backend: RoamBackend;
let connection: RoamConnection;
let events: ConnectionEvent[];
let shown: AttachedConversation;

/** A proxy in front of Roam, to lose what Roam answers, and then the connection. */
class LossyProxy {
	readonly #server = createServer((client) => {
		const upstream = connectTo(server.port, "127.0.0.1");
		for (const [from, to] of [
			[client, upstream],
			[upstream, client],
		] as const) {
			from.on("data", (data) => {
				if (from === client || !this.deaf) to.write(data);
			});
			from.on("close", () => to.destroy());
			from.on("error", () => {});
			this.#open.add(from);
		}
	});
	readonly #open = new Set<Socket>();
	/** Whether what Roam says is dropped; what it's told still reaches it. */
	deaf = false;

	async listen(): Promise<string> {
		await new Promise<void>((done) => this.#server.listen(0, "127.0.0.1", done));
		return `127.0.0.1:${(this.#server.address() as { port: number }).port}`;
	}

	cut(): void {
		for (const socket of this.#open) socket.destroy();
		this.#open.clear();
	}

	close(): void {
		this.cut();
		this.#server.close();
	}
}

/** Connect, as the client does at its start and after each drop. */
async function connect(): Promise<void> {
	connection = await backend.connect();
	connection.onEvent((event) => events.push(event));
}

async function eventually<T>(
	what: string,
	look: () => T | undefined | false | Promise<T | undefined | false>,
): Promise<T> {
	for (let tries = 0; tries < 300; tries++) {
		const found = await look();
		if (found !== undefined && found !== false) return found as T;
		await sleep(50);
	}
	throw new Error(`waited 15 s for ${what}: ${JSON.stringify(shown.current?.items).slice(0, 2000)}`);
}

/** Who said what in the transcript shown. */
function said(view: TranscriptView | undefined = shown.current): [string, string][] {
	return (view?.items ?? []).flatMap((item): [string, string][] => {
		const message = item.kind === "entry" ? item.entry.model?.[0] : undefined;
		if (message?.role !== "user" && message?.role !== "assistant") return [];
		const { content } = message;
		const words =
			typeof content === "string" ? content : content.map((part) => ("text" in part ? part.text : "")).join("");
		return [[message.role, words]];
	});
}
const live = () => (shown.current?.docs["pi.live"] ?? {}) as { run?: unknown; generation?: { message?: unknown } };
const agent = () =>
	shown.current?.docs["pi.agent"] as unknown as { cwd: string; thinkingLevel: string; model: unknown };

const submit = (text: string, whenBusy: "steer" | "followUp" = "steer") =>
	connection.request("submit", { text, whenBusy });
const list = async (cwd?: string): Promise<ConversationSummary[]> =>
	(await connection.request("list", cwd === undefined ? {} : { cwd })).conversations;
/** Send `text`, and wait until its run has ended with an answer. */
async function ask(text: string): Promise<void> {
	const before = said().length;
	await submit(text);
	await eventually("the answer", () => said().length >= before + 2 && live().run === undefined);
}
/** A message the stand-in never finishes answering, being answered. */
async function askSlowly(): Promise<void> {
	await submit("SLOW");
	await eventually("the slow answer", () => live().generation?.message !== undefined);
}

beforeEach(async () => {
	dir = await realpath(await mkdtemp(join(tmpdir(), "pier-roam-")));
	project = ids.folder(join(dir, "project"));
	await mkdir(join(project, ".worktrees", "branch"), { recursive: true });
	await mkdir(join(dir, "tmp"));
	await mkdir(join(dir, "admin"));
	process.env.TMPDIR = join(dir, "tmp");
	await cp(PLUGIN, join(dir, "claude-code"), { recursive: true, filter: (path) => !path.endsWith("/test") });
	const fake = join(dir, "claude");
	await cp(join(PLUGIN, "test", "fake-claude.mjs"), fake);
	await chmod(fake, 0o755);
	await writeFile(join(dir, "mode"), "ok");
	process.env.PI_CLAUDE_CODE_COMMAND = fake;
	process.env.FAKE_CLAUDE = join(dir, "mode");
	await writeFile(join(dir, "admin", "pi.json"), JSON.stringify(DEFAULTS));
	server = await testServer(
		{ plugins: [join(dir, "claude-code")], idleMs: 60_000, admin: { folder: join(dir, "admin") } },
		context,
	);
	owner = await machineOwner(server, context);
	proxy = new LossyProxy();
	const address = await proxy.listen();
	backend = new RoamBackend(() => RoamClient.connect(address, server.token(owner), `127.0.0.1:${server.port}`));
	events = [];
	await connect();
	shown = new AttachedConversation(connection);
	// A model is refused until Claude Code has named it.
	await shown.attach({ kind: "new" }, dir);
	await eventually("the models", async () => (await connection.request("models", {})).models.length > 0);
	await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		await makeWorkspace(things, Project, { workspace: pi, name: "Heron", input: { folder: project }, by }, ctx);
	}, context);
});
afterEach(async () => {
	if (temporary === undefined) delete process.env.TMPDIR;
	else process.env.TMPDIR = temporary;
	proxy.close();
	await server.close(context);
	await rm(dir, { recursive: true, force: true });
});

describe("a new session", () => {
	it("is made with its first message, which names it, in the project its directory is in", async () => {
		const worktree = join(project, ".worktrees", "branch");
		const { created, note } = await shown.attach({ kind: "new" }, worktree);
		assert.equal(created, true);
		assert.match(note ?? "", /the project Heron/u);
		assert.equal(agent().cwd, worktree);
		assert.deepEqual(agent().model, { provider: "claude-code", modelId: "claude-opus-5-6" });
		assert.deepEqual(await list(), [], "nothing is made yet");

		await ask("where are you?");
		assert.deepEqual(said(), [
			["user", "where are you?"],
			["assistant", `cwd=${worktree} model=opus`],
		]);
		await eventually("its name", () => shown.marks.name === "where are you?");
		const [session, ...others] = await list();
		assert.deepEqual(others, []);
		assert.equal(session?.name, "where are you?");
		assert.equal(session?.cwd, worktree);
	});

	it("goes in no project from a directory outside them all, even one with a project's name in front", async () => {
		await mkdir(`${project}-else`);
		const { note } = await shown.attach({ kind: "new" }, `${project}-else`);
		assert.match(note ?? "", /no project/u);
	});

	it("works in the nearest folder that's there, from a worktree since removed", async () => {
		await rm(join(project, ".worktrees"), { recursive: true });
		const { note } = await shown.attach({ kind: "new" }, join(project, ".worktrees", "branch"));
		assert.equal(agent().cwd, project);
		assert.match(note ?? "", /the project Heron/u);
	});

	it("is one, whose messages are in order, when two are sent at once", async () => {
		await shown.attach({ kind: "new" }, project);
		await Promise.all([submit("first"), submit("second", "followUp")]);
		await eventually("both answers", () => said().filter(([role]) => role === "assistant").length === 2);
		assert.deepEqual(
			said().flatMap(([role, words]) => (role === "user" ? [words] : [])),
			["first", "second"],
		);
		assert.equal((await list()).length, 1);
	});
});

describe("continuing", () => {
	it("opens the newest session of this very directory, else a new one", async () => {
		await shown.attach({ kind: "new" }, project);
		await ask("in the project");
		await shown.attach({ kind: "new" }, dir);
		await ask("above it");

		assert.equal((await shown.attach({ kind: "continue" }, project)).created, false);
		assert.deepEqual(said()[0], ["user", "in the project"]);
		assert.equal((await list(project)).length, 1);
		// Entry ids start over in each session: what's shown is this one's alone.
		assert.equal(said().length, 2);
		assert.equal((await shown.attach({ kind: "continue" }, join(project, ".worktrees"))).created, true);
		assert.deepEqual(said(), []);
	});
});

describe("a run", () => {
	it("takes back what's queued: by itself, and from what a stop withdrew", async () => {
		await shown.attach({ kind: "new" }, project);
		await askSlowly();
		const queued = () =>
			(shown.current?.docs["pi.inbox"] as { items?: { content: unknown }[] } | undefined)?.items ?? [];
		await submit("one", "followUp");
		await submit("two", "followUp");
		await eventually("the queue", () => queued().length === 2);
		assert.deepEqual(
			queued().map((item) => item.content),
			["one", "two"],
			"as its sender wrote it",
		);
		assert.deepEqual((await connection.request("dequeue", {})).texts, ["one", "two"]);
		await eventually("the empty queue", () => queued().length === 0);

		await submit("three", "followUp");
		await eventually("the queue", () => queued().length === 1);
		assert.deepEqual(await connection.request("abort", {}), { texts: ["three"] });
		await eventually("the end of the run", () => live().run === undefined);
	});
});

describe("the model", () => {
	it("is chosen for a session before it's made, and after, at a level it has", async () => {
		await shown.attach({ kind: "new" }, project);
		const sonnet = { provider: "claude-code", modelId: "claude-sonnet-5-6" };
		const { thinkingLevel } = await connection.request("configure", { model: sonnet });
		assert.equal(thinkingLevel, "high");
		assert.deepEqual(agent().model, sonnet);
		await ask("who are you?");
		assert.match(said()[1]?.[1] ?? "", /model=sonnet/u);

		await connection.request("configure", { model: { ...sonnet, modelId: "claude-opus-5-6" }, thinkingLevel: "low" });
		await eventually("the choice", () => agent().thinkingLevel === "low");
		await ask("and now?");
		assert.match(said()[3]?.[1] ?? "", /model=opus/u);
		assert.ok(((await connection.request("model", { ...sonnet })).contextWindow ?? 0) > 0);
		await assert.rejects(connection.request("configure", { model: { ...sonnet, modelId: "none" } }), /no model/u);
	});

	it("thinks at the nearest level it has, the next higher first", () => {
		assert.equal(levelOf("medium", ["off", "low", "high"]), "high");
		assert.equal(levelOf("max", ["off", "low", "high"]), "high");
		assert.equal(levelOf("low", ["off", "low", "high"]), "low");
		assert.equal(levelOf("high", []), "off");
	});
});

describe("the list", () => {
	it("says which work, which wait to be read, and which are read", async () => {
		await shown.attach({ kind: "new" }, project);
		await ask("hello");
		const state = async () => (await list())[0]?.state;
		await eventually("an answer nobody has seen", async () => (await state()) === "waiting");
		await connection.request("read", { answeredAt: Date.now() });
		await eventually("the read mark", () => shown.marks.readAt !== undefined && shown.marks.readAt > 1);
		assert.equal(await state(), undefined);
		// A mark only rises: an older one changes nothing, and is no error.
		await connection.request("read", { answeredAt: 5 });
		assert.equal(await state(), undefined);
		await askSlowly();
		await eventually("the work", async () => (await state()) === "working");
	});

	it("has the name a person gives, and archived sessions as done, which opening one restores", async () => {
		await shown.attach({ kind: "new" }, project);
		await assert.rejects(connection.request("name", { name: "Early" }), /nothing was sent/u);
		await ask("hello");
		await connection.request("name", { name: "Heron work" });
		await eventually("the name", () => shown.marks.name === "Heron work");
		await askSlowly();
		await assert.rejects(connection.request("done", {}), /still working/u);
		await connection.request("abort", {});
		const archived = shown.number as number;
		assert.deepEqual(await connection.request("done", {}), { marked: true, archived: true });
		const listed = (await list()).map(({ name, state }) => ({ name, state }));
		assert.deepEqual(listed, [{ name: "Heron work", state: "done" }]);
		assert.deepEqual(await list(project), [], "Roam doesn't say where it worked");
		assert.equal(
			events.some((event) => event.event === "ended"),
			false,
			"its own doing is no news",
		);
		// A client that showed it doesn't bring it back by itself, and a person who picks it does.
		await assert.rejects(shown.reattach(connection, project), /isn't there any more/u);
		const { created, note } = await shown.attach({ kind: "number", number: archived }, project);
		assert.equal(created, false);
		assert.match(note ?? "", /restored/u);
		assert.deepEqual(said()[0], ["user", "hello"]);
		// It takes messages again. (The stand-in is told the history, SLOW with it, so it never finishes.)
		await submit("are you back?");
		await eventually("an answer under way", () => live().generation?.message !== undefined);
		assert.notEqual((await list())[0]?.state, "done");
	});

	it("has every archived session, more than Roam gives at once", async () => {
		const other = await RoamClient.connect(`127.0.0.1:${server.port}`, server.token(owner));
		const place = await other.place(project);
		for (let made = 0; made < 60; made++) await other.archive(await other.make(place, place.model!));
		assert.equal((await list()).filter(({ state }) => state === "done").length, 60);
		other.close();
	});
});

describe("a session shown elsewhere too", () => {
	it("ends here once it's archived there", async () => {
		await shown.attach({ kind: "new" }, project);
		await ask("hello");
		const other = await RoamClient.connect(`127.0.0.1:${server.port}`, server.token(owner));
		const [session] = await other.sessions();
		await other.archive(session!.session);
		await eventually("the end", () => shown.ended !== undefined);
		assert.match(shown.ended ?? "", /archived/u);
		other.close();
	});
});

describe("a dropped connection", () => {
	it("sends a message whose answer it lost once more, and Roam takes it once", async () => {
		await shown.attach({ kind: "new" }, project);
		await ask("before");
		proxy.deaf = true;
		const sent = submit("during");
		// Roam has it, and its answer is lost.
		const other = await RoamClient.connect(`127.0.0.1:${server.port}`, server.token(owner));
		const [session] = await other.sessions();
		const watched = await other.open(session!.session, () => {});
		await eventually(
			"the message at Roam",
			() => watched.view.entries.filter((entry) => entry.kind === "pi.user").length === 2,
		);
		proxy.cut();
		await connection.closed;
		await sent;
		assert.deepEqual(backend.unsent, ["during"]);

		proxy.deaf = false;
		await connect();
		await shown.reattach(connection, project);
		assert.deepEqual(backend.unsent, []);
		await eventually("the answer", () => said().length === 4 && live().run === undefined);
		await sleep(300);
		assert.deepEqual(
			said().flatMap(([role, words]) => (role === "user" ? [words] : [])),
			["before", "during"],
		);
		other.close();
	});
});

describe("a long session", () => {
	const SENT = Array.from({ length: 34 }, (_, index) => `message ${index + 1}`);
	const users = () => said().flatMap(([role, words]) => (role === "user" ? [words] : []));
	const kinds = () => new Set(shown.current?.items.map((item) => item.kind));

	it("has no hole after an outage it went on in, and loads its earlier messages page by page", async () => {
		await shown.attach({ kind: "new" }, project);
		await ask(SENT[0] as string);
		proxy.cut();
		await connection.closed;
		const other = await RoamClient.connect(`127.0.0.1:${server.port}`, server.token(owner));
		const [session] = await other.sessions();
		const elsewhere = await other.open(session!.session, () => {});
		for (const [index, text] of SENT.slice(1).entries()) {
			await elsewhere.send(text, "followUp", `elsewhere-${index}`);
			// Each in a run of its own, so there are as many entries however fast this goes.
			await eventually(`the answer to ${text}`, () => {
				const [asked, answered] = elsewhere.view.entries.slice(-2);
				const mine = asked?.kind === "pi.user" && asked.model?.[0]?.content === text;
				return mine && answered?.kind === "pi.assistant" && elsewhere.view.docs["pi.live"]?.run === undefined;
			});
		}
		other.close();

		await connect();
		await shown.reattach(connection, project);
		assert.ok(kinds().has("gap"), "more was missed than Roam's window holds");
		await shown.fillGaps(context);
		assert.deepEqual(users(), SENT);

		const fresh = new AttachedConversation(connection);
		await fresh.attach({ kind: "continue" }, project);
		shown = fresh;
		assert.ok(kinds().has("earlier"));
		assert.ok(users().length < SENT.length);
		for (let pages = 0; pages < 5 && kinds().has("earlier"); pages++) await fresh.loadEarlier(context);
		assert.deepEqual([...kinds()], ["entry"]);
		assert.deepEqual(users(), SENT);
	});
});

describe("leaving", () => {
	it("doesn't stop a run, which the next client finds finished", async () => {
		await shown.attach({ kind: "new" }, project);
		await submit("on its own");
		connection.close();
		await connection.closed;
		await connect();
		shown = new AttachedConversation(connection);
		await shown.attach({ kind: "continue" }, project);
		await eventually("the answer", () => said().length === 2 && live().run === undefined);
	});

	it("for a session that isn't there stays with the one shown", async () => {
		await assert.rejects((await backend.connect()).request("submit", { text: "to nobody" }), /Not attached/u);
		await shown.attach({ kind: "new" }, project);
		await ask("still here");
		await assert.rejects(shown.attach({ kind: "number", number: 99 }, project), /No such session/u);
		await ask("and answering");
		assert.equal(said().length, 4);
	});
});

describe("Roam itself", () => {
	it("refuses a wrong token without a retry's use, and what it has no command for", async () => {
		await assert.rejects(RoamClient.connect(`127.0.0.1:${server.port}`, "wrong"), /refused the sign-in/u);
		await assert.rejects(connection.request("fork", { before: 1 as never }), /no \/fork yet/u);
	});
});
