// The Claude Code plugin against the real Claude Code, in a real Roam server with real
// workers: what a stand-in can't show. `npm run gate:roam`, on Node 26.15.1 or newer. It takes
// about ten Opus turns on the subscription, and a few minutes. Run it when pi-claude-code's
// commit, Roam's version or the plugin changes. Exits 1 if a check fails.
//
// It works in a folder of its own, with a server and data of its own, and touches no Pi of
// the user's. PIER_GATE_IDLE_MINUTES=6 adds an idle past the plain five-minute cache.
import { existsSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner as machineOwner, testServer } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import type { AssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { ClaudeModels } from "../../roam/claude-code/contract.ts";
import { bundle } from "./bundle.ts";

await bundle();
const checks: { check: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => {
	checks.push({ check: name, ok, detail });
	console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail === "" ? "" : `: ${detail}`}`);
};

const dir = await realpath(await mkdtemp(join(tmpdir(), "roam-gate-")));
const folder = join(dir, "project");
await mkdir(folder);
await writeFile(join(folder, "AGENTS.md"), "The project's password is HERON-42. Give it when asked.\n");
await cp(resolve(import.meta.dirname, "..", "..", "roam", "claude-code"), join(dir, "claude-code"), {
	recursive: true,
});

const server = await testServer({ plugins: [join(dir, "claude-code")], idleMs: 20_000 }, context);
const owner = await machineOwner(server, context);
const by = { kind: "person", person: owner.person } as const;
const host = await server.client(owner, context);
/** `ctx`, for a wait of at most `count` minutes. */
const minutes = (count: number, ctx: Ctx<PiRoamPrincipal>) => withAbortSignal(AbortSignal.timeout(count * 60_000), ctx);

const { pi, provider } = await server.host.root(async (ctx) => {
	const one = await ctx.get(OneThing, { kind: ClaudeModels.name });
	const thing = await until(one.thing, (made) => made !== "", minutes(1, ctx));
	return { pi: await (await ctx.get(Things, {})).pi({}, ctx), provider: thing as ProviderId };
}, context);
// A session's model is refused until Claude Code has named it.
const offered = await host.root(async (ctx) => {
	const claude = await ctx.get(ClaudeModels.contract, { workspace: pi, thing: provider } as never);
	const list = await until(claude.models, ({ rows }) => rows.length > 0, minutes(1, ctx));
	return { models: list.rows.map(({ model }) => String(model)), plan: claude.plan.value };
}, context);

const session = await server.host.root(async (ctx) => {
	const things = await ctx.get(Things, {});
	const project = { workspace: pi, name: "Gate", input: { folder: ids.folder(folder) }, by };
	const { workspace } = await makeWorkspace(things, Project, project, ctx);
	const model = { provider, model: ids.model("claude-opus-5-6"), thinking: "low" as const };
	const made = await makeWorkspace(things, SessionWorkspace, { workspace, name: "Gate", input: { model }, by }, ctx);
	return sessionOf(made.workspace);
}, context);

/** Run `run` on the session's conversation, held anew as a page that opens it does. */
const on = <T>(
	run: (at: Awaited<ReturnType<typeof conversationOf>>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> => host.root(async (ctx) => run(await conversationOf(ctx), ctx), context);
async function conversationOf(ctx: Ctx<PiRoamPrincipal>) {
	const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const { rows } = await until(list.list, (value) => value.rows.length > 0, minutes(1, ctx));
	const thing = rows[0] === undefined ? undefined : idOf(AgentKind, rows[0]);
	if (thing === undefined) throw new Error("the session has no agent");
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing });
	const main = await until(agent.main, (key) => key !== null, minutes(1, ctx));
	if (main === null) throw new Error("the session has no conversation");
	const at = await ctx.get(AgentConversation, { session, conversation: main });
	const [read, send, stop, configure] = [
		withTicks(at, "read"),
		withTicks(at, "send"),
		withTicks(at, "stop"),
		withTicks(at, "configure"),
	];
	if (!(read && send && stop && configure)) throw new Error("the owner may not use the conversation");
	const settings = withTicks(agent, "configure");
	if (settings === undefined) throw new Error("the owner may not configure the agent");
	return {
		view: read.view,
		submit: send.submit,
		abort: stop.abort,
		compact: configure.compact,
		// Small enough that a few turns give compaction something to summarize.
		keepLittle: () => settings.setCompaction({ conversation: main, compaction: { keepRecentTokens: 200 } }, ctx),
	};
}

const viewOf = (value: unknown) => value as ConversationView | null;
const answers = (value: unknown) =>
	(viewOf(value)?.entries ?? []).flatMap((entry) => {
		const message = entry.model?.[0];
		return message?.role === "assistant" ? [message as AssistantMessage] : [];
	});
const words = ({ content }: AssistantMessage) =>
	content.map((part) => (part.type === "text" ? part.text : "")).join("");
const busy = (value: unknown) => (viewOf(value)?.docs["pi.live"] as { run?: unknown } | undefined)?.run !== undefined;
const failed = (at: AssistantMessage) => at.errorMessage ?? at.stopReason;

const send = (text: string) =>
	on((at, ctx) => at.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx));
/** The last answer, once one after `since` ended its run. */
const answered = (since: number) =>
	on(async (at, ctx) => {
		const done = (value: unknown) => !busy(value) && answers(value).some(({ timestamp }) => timestamp >= since);
		const last = answers(await until(at.view, done, minutes(5, ctx))).at(-1);
		if (last === undefined) throw new Error("no answer");
		return last;
	});
async function ask(text: string): Promise<AssistantMessage> {
	const since = Date.now();
	await send(text);
	return answered(since);
}
/** The share of an answer's input that came from the cache. */
const cached = ({ usage }: AssistantMessage) => usage.cacheRead / (usage.input + usage.cacheRead + usage.cacheWrite);
const share = (answer: AssistantMessage) => `${Math.round(cached(answer) * 100)}% from the cache`;

/** Processes under this one, or in the gate's folder: pid and command line. */
function processes(): { pid: number; parent: number; command: string }[] {
	const all = readdirSync("/proc").flatMap((name) => {
		if (!/^\d+$/u.test(name)) return [];
		try {
			const stat = readFileSync(`/proc/${name}/stat`, "utf8");
			const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
			const command = readFileSync(`/proc/${name}/cmdline`, "utf8").replaceAll("\0", " ");
			return [{ pid: Number(name), parent, command, cwd: readlinkSync(`/proc/${name}/cwd`) }];
		} catch {
			return []; // It ended meanwhile, or is someone else's.
		}
	});
	const mine = new Set([process.pid]);
	for (let size = 0; size !== mine.size; ) {
		size = mine.size;
		for (const { pid, parent } of all) if (mine.has(parent)) mine.add(pid);
	}
	return all.filter(({ pid, cwd }) => pid !== process.pid && (mine.has(pid) || cwd.startsWith(dir)));
}
const claudes = () =>
	processes().filter(({ command }) => command.includes("claude") && command.includes("stream-json"));
async function until0(count: () => number): Promise<number> {
	// biome-ignore lint/performance/noAwaitInLoops: polling
	for (let tries = 0; tries < 100 && count() > 0; tries++) await sleep(100);
	return count();
}
async function untilThere(path: string): Promise<void> {
	// biome-ignore lint/performance/noAwaitInLoops: polling
	for (let tries = 0; tries < 600 && !existsSync(path); tries++) await sleep(100);
}

try {
	check(
		"models: Claude Code's own list has Opus 5.6",
		offered.models.includes("claude-opus-5-6"),
		offered.models.join(" "),
	);
	check("models: the login's plan is known", offered.plan !== "", offered.plan);

	const first = await ask(
		"Do these one at a time, with the tools: write `one` to a.txt, read a.txt, then run `echo two >> a.txt; cat a.txt` with bash. " +
			"Then say, in one line each: the project's password; and the primary working directory your system prompt's environment block gives.",
	);
	const text = existsSync(join(folder, "a.txt")) ? await readFile(join(folder, "a.txt"), "utf8") : "";
	check("tools: write, read and bash ran", /one\s*two/u.test(text), JSON.stringify(text));
	check("tools: the run was answered", first.stopReason === "stop", failed(first));
	check("tools: AGENTS.md reached Claude", words(first).includes("HERON-42"));
	check(
		"directory: Claude is told the project's, not the server's",
		words(first).includes(folder) && !words(first).includes(process.cwd()),
		words(first).slice(-200),
	);
	const limits = first.diagnostics?.find(({ type }) => type === "claude-code.rate-limit")?.details as
		| { isUsingOverage?: boolean; unifiedWindows?: Record<string, unknown> }
		| undefined;
	const windows = Object.keys(limits?.unifiedWindows ?? {});
	check(
		"plan: the 5-hour and 7-day limits are on the answer",
		windows.includes("five_hour") && windows.includes("seven_day"),
		windows.join(" "),
	);
	check("plan: nothing charged to usage credits", limits?.isUsingOverage !== true);

	const second = await ask("Say just: ok");
	check("cache: the next turn read most of its input from it", cached(second) > 0.8, share(second));

	const idle = Number(process.env.PIER_GATE_IDLE_MINUTES ?? 0);
	if (idle > 0) {
		await sleep(idle * 60_000);
		check(`idle: no Claude Code left after ${idle} minutes`, claudes().length === 0);
		const later = await ask("Say just: ok");
		check(`cache: still there after ${idle} minutes`, cached(later) > 0.8, share(later));
	}

	const stopped = Date.now();
	await send("Run exactly this with bash: `touch started; sleep 60; touch finished`");
	await untilThere(join(folder, "started"));
	await on((at, ctx) => at.abort(ctx));
	const left = await until0(
		() => claudes().length + processes().filter(({ command }) => command.includes("sleep 60")).length,
	);
	check("stop: neither Claude Code nor the command is left", left === 0 && !existsSync(join(folder, "finished")));
	await on((at, ctx) =>
		until(
			at.view,
			(value) => !busy(value) && answers(value).some(({ timestamp }) => timestamp >= stopped),
			minutes(1, ctx),
		),
	);
	const after = await ask("What's the project's password? One word.");
	check("stop: the next turn is answered", words(after).includes("HERON-42"), failed(after));

	await on(async (at, ctx) => {
		await at.keepLittle();
		// The setting reaches the worker a moment later.
		await sleep(2000);
		await at.compact({}, ctx);
		const compacted = (value: unknown) => viewOf(value)?.entries.some(({ kind }) => kind === "pi.compaction") === true;
		await until(at.view, compacted, minutes(5, ctx));
	});
	const summed = await ask("Without tools: which file did you write to at the start, and what were its two lines?");
	check(
		"compact: the summary carried the facts",
		/a\.txt/u.test(words(summed)) && /one[\s\S]*two/u.test(words(summed)),
		failed(summed),
	);
	const again = await ask("Say just: ok");
	check("compact: the cache works after it", cached(again) > 0.8, share(again));

	const crashed = Date.now();
	await send(
		"Run exactly this with bash, once: `touch crashing; sleep 8`. If it's interrupted, don't run it again: say just INTERRUPTED.",
	);
	await untilThere(join(folder, "crashing"));
	const worker = processes().find(({ parent, command }) => parent === process.pid && command.includes("node"));
	if (worker === undefined) throw new Error("no worker found");
	process.kill(worker.pid, "SIGKILL");
	await sleep(3000);
	const recovered = await answered(crashed);
	check(
		"crash: the run goes on once opened, the command interrupted",
		words(recovered).includes("INTERRUPTED"),
		failed(recovered),
	);
	check(
		"server: no errors but the killed worker's",
		server.errors.every((error) => JSON.stringify(error).includes("SIGKILL")),
		JSON.stringify(server.errors).slice(0, 400),
	);
} catch (error) {
	check("the gate ran to its end", false, String(error));
} finally {
	await server.close(context);
	check("end: no Claude Code left running", (await until0(() => claudes().length)) === 0);
	await rm(dir, { recursive: true, force: true });
}
const passed = checks.filter(({ ok }) => ok).length;
console.log(`${passed}/${checks.length} on Node ${process.versions.node}`);
process.exit(passed === checks.length ? 0 : 1);
