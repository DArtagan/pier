// The provider in a real Roam server with real session workers, and a stand-in for Claude Code
// (fake-claude.mjs): what pier's daemon does around pi-claude-code, done here too.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import type { AssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { ClaudeModels } from "../contract.ts";

const PLUGIN = resolve(import.meta.dirname, "..");
const OPUS = "claude-opus-5-6";

const temporary = process.env.TMPDIR;
let dir: string;
let folder: FolderPath;
let mode: string;
let server: TestServer;
let owner: PagePerson;
let pi: WorkspaceId;
let project: WorkspaceId;
let provider: ProviderId;

/** How the stand-in behaves from now on. */
const behave = (as: "ok" | "out" | "fail" | "silent") => writeFile(mode, as);

const asServer = <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => server.host.root(run, context);
const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) =>
	(await server.client(owner, context)).root(run, context);

/** The provider's thing as its owner sees it. */
const claude = (ctx: Ctx<PiRoamPrincipal>) =>
	ctx.get(ClaudeModels.contract, { workspace: pi, thing: provider } as never);

/** The models offered, once the plugin has asked at least once. */
const models = () =>
	asOwner(async (ctx) => {
		const { rows } = await until((await claude(ctx)).models, (list) => list.rows.length > 0, within("models", ctx));
		return rows;
	});
const problem = (wanted: RegExp) =>
	asOwner(async (ctx) => until((await claude(ctx)).problem, (said) => wanted.test(said), within("problem", ctx)));
const refresh = () => asOwner(async (ctx) => withTicks(await claude(ctx), "manage")?.refreshModels({}, ctx));

/** Start Roam with the plugin, and `config` as its `pi.json`. */
async function start(config: object = {}): Promise<void> {
	const root = join(dir, "claude-code");
	await writeFile(join(dir, "admin", "pi.json"), JSON.stringify(config));
	server = await testServer({ plugins: [root], idleMs: 60_000, admin: { folder: join(dir, "admin") } }, context);
	await found();
	// A default model is checked as the project is made, so Claude Code has to have named it.
	if ("kinds" in config) await models();
	project = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		return (await makeWorkspace(things, Project, { workspace: pi, name: "P", input: { folder }, by }, ctx)).workspace;
	});
}

/** The owner, the Pi, and the provider the plugin makes in it. */
async function found(): Promise<void> {
	owner = await machineOwner(server, context);
	pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	provider = await asServer(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: ClaudeModels.name });
		return (await until(one.thing, (thing) => thing !== "", within("the provider", ctx))) as ProviderId;
	});
}

/** A new session in the project, on Opus unless `input` says otherwise. */
const session = (
	input: { model?: { provider: ProviderId; model: ReturnType<typeof ids.model>; thinking: "high" } } = {
		model: { provider, model: ids.model(OPUS), thinking: "high" },
	},
): Promise<SessionId> =>
	asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		return sessionOf(
			(await makeWorkspace(things, SessionWorkspace, { workspace: project, name: "S", input, by }, ctx)).workspace,
		);
	});

async function conversationOf(at: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const list = await ctx.get(ThingsList, { workspace: at, kind: AgentKind.name, from: "" });
	const { rows } = await until(list.list, (value) => value.rows.length > 0, within("the agent", ctx));
	const agent = await ctx.get(AgentKind.contract, { workspace: at, thing: idOf(AgentKind, rows[0]!)! });
	const main = (await until(agent.main, (key) => key !== null, within("main", ctx)))!;
	return ctx.get(AgentConversation, { session: at, conversation: main });
}

const answersOf = (view: unknown) =>
	((view as ConversationView | null)?.entries ?? []).flatMap((entry) => {
		const message = entry.model?.[0];
		return message?.role === "assistant" ? [message as AssistantMessage] : [];
	});
const textOf = (message: AssistantMessage) =>
	message.content.map((part) => (part.type === "text" ? part.text : "")).join("");

/** Send `text`, and wait for the answer it gets, whatever becomes of it. */
const ask = (at: SessionId, text: string) =>
	asOwner(async (ctx) => {
		const conversation = await conversationOf(at, ctx);
		const { view } = withTicks(conversation, "read")!;
		const before = answersOf(await until(view, (value) => value !== null, within("the view", ctx))).length;
		await withTicks(conversation, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const after = await until(view, (value) => answersOf(value).length > before, within("the answer", ctx));
		return answersOf(after).at(-1)!;
	});

/** The folders made for Claude Code's files, the system prompt among them. */
const files = async () => (await readdir(join(dir, "tmp"))).filter((name) => /^pi(?:er)?-claude-code-/u.test(name));

/** The stand-in's processes that still run. */
async function running(): Promise<number[]> {
	const pids = (await readdir(dir)).flatMap((name) => /^mode\.(\d+)$/u.exec(name)?.[1] ?? []).map(Number);
	return pids.filter((pid) => existsSync(`/proc/${pid}`));
}
async function untilNoneRuns(): Promise<void> {
	for (let tries = 0; tries < 50 && (await running()).length > 0; tries++) await sleep(100);
	assert.deepEqual(await running(), []);
}

beforeEach(async () => {
	dir = await realpath(await mkdtemp(join(tmpdir(), "roam-claude-code-")));
	folder = ids.folder(join(dir, "project"));
	await mkdir(folder);
	await mkdir(join(dir, "tmp"));
	await mkdir(join(dir, "admin"));
	process.env.TMPDIR = join(dir, "tmp");
	mode = join(dir, "mode");
	// A copy: a plugin under test can't hold a node_modules of Roam's, as this repository does.
	await cp(PLUGIN, join(dir, "claude-code"), { recursive: true, filter: (path) => !path.endsWith("/test") });
	const fake = join(dir, "claude");
	await cp(join(PLUGIN, "test", "fake-claude.mjs"), fake);
	await chmod(fake, 0o755);
	process.env.PI_CLAUDE_CODE_COMMAND = fake;
	process.env.FAKE_CLAUDE = mode;
	delete process.env.PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS;
	await behave("ok");
});
afterEach(async () => {
	await server.close(context);
	await untilNoneRuns();
	const left = await files();
	if (temporary === undefined) delete process.env.TMPDIR;
	else process.env.TMPDIR = temporary;
	await rm(dir, { recursive: true, force: true });
	assert.deepEqual(left, [], "files left once Roam stopped");
});

describe("Claude Code's models", () => {
	it("are the ones it lists, each once, with pi's figures", async () => {
		await start();
		const rows = await models();
		assert.deepEqual(rows.map(({ model }) => model).sort(), [OPUS, "claude-sonnet-5-6"]);
		const opus = rows.find(({ model }) => model === OPUS)!;
		assert.equal(opus.name, "Claude Opus 5.6");
		assert.equal(opus.contextWindow, 1_000_000);
		assert.deepEqual(opus.cost, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
		assert.ok(opus.thinkingLevels.includes("high"));
	});

	it("stay when it can't be asked, also over a restart, and it says why", async () => {
		await start();
		await models();
		await behave("fail");
		server = await server.restart(context);
		await found();
		await problem(/Couldn't ask claude for its models: .*discovery failed/u);
		assert.ok((await models()).some(({ model }) => model === OPUS));
	});

	it("say when it's logged out, and come back on Refresh", async () => {
		await behave("out");
		await start();
		await problem(/claude auth login/u);
		await behave("ok");
		await refresh();
		await problem(/^$/u);
		assert.equal((await models()).length, 2);
	});

	it("are given up on past the plugin's own deadline", async () => {
		// A second of it, in this copy: pi-claude-code's own, 20 s, would come before the plugin's 30.
		const edited = join(dir, "claude-code", "server.ts");
		const source = await readFile(edited, "utf8");
		const shortened = source.replace("DEADLINE_MS = 30_000;", "DEADLINE_MS = 1_000;");
		assert.notEqual(shortened, source);
		await writeFile(edited, shortened);
		await behave("silent");
		await start();
		await problem(/claude gave no answer within 1 s/u);
	});
});

describe("a session on Claude Code", () => {
	it("is answered in its project's folder, as the model Claude Code named", async () => {
		await start();
		await models();
		const at = await session();
		const answer = await ask(at, "where are you?");
		assert.equal(answer.errorMessage, undefined);
		assert.equal(textOf(answer), `cwd=${folder} model=opus`);
		assert.notEqual(folder, homedir());
	});

	it("asks Claude nothing once its folder is removed, and goes on when it's back", async () => {
		await start();
		await models();
		const at = await session();
		// Its Claude Code is warm, and would answer without being started again.
		await ask(at, "hello");
		await rm(folder, { recursive: true });
		const refused = await ask(at, "where are you?");
		assert.equal(refused.stopReason, "error");
		assert.ok(refused.errorMessage?.includes(`the working directory is gone: ${folder}.`), refused.errorMessage);
		assert.equal(textOf(refused), "");
		await mkdir(folder);
		assert.equal(textOf(await ask(at, "and now?")), `cwd=${folder} model=opus`);
	});

	it("is on the model pi.json names, when it names none", async () => {
		const model = { provider: { thing: ClaudeModels.name }, model: OPUS, thinking: "high" };
		await start({ kinds: { "pi.sessions.defaults": { value: { model } } } });
		const answer = await ask(await session({}), "where are you?");
		assert.equal(textOf(answer), `cwd=${folder} model=opus`);
		assert.equal(answer.providerThinkingLevel, "high");
	});

	it("keeps the plan's limits on the answer, as pier's footer reads them", async () => {
		await start();
		await models();
		const answer = await ask(await session(), "hello");
		const limits = answer.diagnostics?.find(({ type }) => type === "claude-code.rate-limit");
		assert.deepEqual((limits?.details as { unifiedWindows?: unknown } | undefined)?.unifiedWindows, {
			five_hour: { utilization: 0.14, resetsAt: 1794888000, status: "allowed" },
		});
	});

	it("fails an answer charged to usage credits", async () => {
		await start();
		await models();
		const answer = await ask(await session(), "PAID");
		assert.equal(answer.stopReason, "error");
		assert.match(answer.errorMessage ?? "", /Claude Code billing/u);
	});

	it("removes what a killed worker left, when it next starts Claude Code", async () => {
		// No process has this id: Linux's go up to 2^22.
		const dead = join(dir, "tmp", "pier-claude-code-99999999-abcdef");
		await mkdir(dead);
		await start();
		await models();
		await ask(await session(), "hello");
		assert.equal(existsSync(dead), false);
		assert.equal((await files()).length, 1, "its own is kept while it runs");
	});

	it("leaves no Claude Code running once stopped", async () => {
		await start();
		await models();
		const at = await session();
		await asOwner(async (ctx) => {
			const conversation = await conversationOf(at, ctx);
			await withTicks(conversation, "send")!.submit({ parts: ["SLOW"], whenBusy: "steer", requestId: uuidv7() }, ctx);
			for (let tries = 0; tries < 100 && (await running()).length === 0; tries++) await sleep(100);
			assert.equal((await running()).length, 1);
			await sleep(500);
			await withTicks(conversation, "stop")!.abort(ctx);
		});
		await untilNoneRuns();
	});

	it("ends its warm Claude Code, and removes its files, when the plugin is reloaded", async () => {
		await start();
		await models();
		await ask(await session(), "hello");
		assert.equal((await running()).length, 1, "kept warm for the next message");
		assert.equal((await files()).length, 1);
		const edited = join(dir, "claude-code", "worker.ts");
		// A change of code: a comment alone builds the same script, and nothing is reloaded.
		const source = await readFile(edited, "utf8");
		const changed = source.replace('("pier.claude-code",', '("pier.claude-code-edited",');
		assert.notEqual(changed, source);
		await writeFile(edited, changed);
		await until(server.plugins, ({ dirty }) => dirty.length > 0, within("the edit", context));
		await server.apply(context);
		await untilNoneRuns();
		assert.deepEqual(await files(), []);
	});
});
