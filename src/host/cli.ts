#!/usr/bin/env node
// pier: the daemon, and the terminal client that attaches to it.
//   pier                 continue the newest conversation in this directory, or start one
//   pier new             start a new conversation here
//   pier resume <n>      attach to conversation #<n>
//   pier list [--all]    conversations here (or everywhere), newest first
//   pier daemon          run the daemon in the foreground
//   pier roam …          the same client on this host's Pi Roam, in place of the daemon:
//                        `new`, `resume [words of its name]`, `list [--all]`, or continue here
//   pier restore         with the daemon stopped, put back the store as it was before the
//                        last upgrade this pier can read (after going back to an older pier)
// The client runs fullscreen; `--tui-mode regular` keeps the terminal's scrollback, as in pi.
// The socket is $PIER_SOCKET, or $XDG_RUNTIME_DIR/pier/pier.sock. The daemon reads its
// configuration from $PIER_CONFIG, or $XDG_CONFIG_HOME/pier/config.yaml (config.ts): the
// model, the skills it offers beside each project's own, and what tools run with.
// `pier roam` finds Roam by its data directory: $PIER_ROAM_DIR, or the default Pi's.
import { mkdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ModelRuntime, SettingsManager } from "@earendil-works/pi-coding-agent";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CLAUDE_CODE_PROVIDER, loadClaudeCodeProvider, refreshClaudeCodeModels } from "../layer/claude-code.ts";
import { Credentials } from "../layer/credentials.ts";
import { BASE_VARIABLES, loginShell, probeLoginEnvironment } from "../layer/environment.ts";
import { createPrompt } from "../layer/prompt.ts";
import { createSkills } from "../layer/skills.ts";
import { daemonBackend, PierClient } from "./client.ts";
import { byName, listLines } from "./commands.ts";
import { configPath, credentialsOf, describeConfig, readConfig } from "./config.ts";
import type { Backend } from "./connection.ts";
import { daemonAnswers, startDaemon } from "./daemon.ts";
import { defaultMaxTurns, defaultModel, defaultThinkingLevel } from "./defaults.ts";
import { skillPaths, socketPath, stateDir } from "./paths.ts";
import type { AttachTarget } from "./protocol.ts";
import { backupBeforeUpgrade, newerStoreHint, restore, upgradeLine } from "./store-backup.ts";
import { runTui, type TuiMode, takeTuiMode } from "./tui.ts";

const USAGE = `usage: pier [--tui-mode fullscreen|regular] [new | resume <number> | list [--all] | daemon | restore]
       pier [--tui-mode fullscreen|regular] roam [new | resume [words of its name] | list [--all]]`;

async function main(argv: string[]): Promise<number> {
	const taken = takeTuiMode(argv);
	if ("error" in taken) {
		console.error(`pier: ${taken.error}\n${USAGE}`);
		return 2;
	}
	const [command, ...rest] = taken.rest;
	const attach = async (target: AttachTarget) =>
		attachTui({ backend: daemonBackend(await reachable()), target, mode: taken.mode });
	switch (command) {
		case undefined:
			return attach({ kind: "continue" });
		case "new":
			return attach({ kind: "new" });
		case "resume": {
			const number = Number(rest[0]?.replace(/^#/u, ""));
			if (!Number.isInteger(number) || number < 1) {
				console.error(USAGE);
				return 2;
			}
			return attach({ kind: "number", number });
		}
		case "list":
			return list(rest.includes("--all"));
		case "roam":
			return roam(rest, taken.mode);
		case "daemon":
			return daemon();
		case "restore":
			return restoreStore();
		case "-h":
		case "--help":
			console.log(USAGE);
			return 0;
		default:
			console.error(USAGE);
			return 2;
	}
}

async function attachTui(
	shown: { backend: Backend; target: AttachTarget; mode: TuiMode; resume?: boolean },
	cwd = process.cwd(),
): Promise<number> {
	// pi's own settings, read only: its theme, and whether thinking starts hidden.
	return runTui({ ...shown, settings: SettingsManager.create(process.cwd()), cwd });
}

/** `pier roam`: the client on this host's Pi Roam. */
async function roam([command, ...rest]: string[], mode: TuiMode): Promise<number> {
	// Loaded for this alone: the rest of pier needs nothing of Roam's.
	const [{ RoamBackend }, { RoamClient }, { roamDir }] = await Promise.all([
		import("./roam.ts"),
		import("../layer/roam/client.ts"),
		import("../layer/roam/sign-in.ts"),
	]);
	const backend = new RoamBackend(() => RoamClient.signIn(roamDir(), join(stateDir(), "roam-tokens.json")));
	// As Roam spells a folder, its links resolved.
	const cwd = await realpath(process.cwd());
	const attach = async (target: AttachTarget, resume = false) => {
		const code = await attachTui({ backend, target, mode, resume }, cwd);
		for (const text of backend.unsent) console.error(`pier: Roam didn't confirm this message: ${text}`);
		return code;
	};
	switch (command) {
		case undefined:
			return attach({ kind: "continue" });
		case "new":
			return attach({ kind: "new" });
		case "resume": {
			const words = rest.join(" ");
			if (words === "") return attach({ kind: "new" }, true);
			const found = byName(await sessions(backend), words);
			const [only] = found;
			if (only !== undefined && found.length === 1) return attach({ kind: "number", number: only.number });
			console.error(only === undefined ? `pier: no session's name has “${words}”` : "pier: more than one has that:");
			for (const line of listLines(found, true, false)) console.error(line);
			return 1;
		}
		case "list": {
			const all = rest.includes("--all");
			const listed = await sessions(backend, all ? undefined : cwd);
			for (const line of listLines(listed, all, false)) console.log(line);
			return 0;
		}
		default:
			console.error(USAGE);
			return 2;
	}
}

async function sessions(backend: Backend, cwd?: string) {
	const connection = await backend.connect();
	try {
		return (await connection.request("list", cwd === undefined ? {} : { cwd })).conversations;
	} finally {
		connection.close();
	}
}

async function list(all: boolean): Promise<number> {
	const client = await PierClient.connect(await reachable());
	try {
		const { conversations } = await client.request("list", all ? {} : { cwd: process.cwd() });
		for (const line of listLines(conversations, all)) console.log(line);
		return 0;
	} finally {
		client.close();
	}
}

/** The socket, if a daemon answers on it. */
async function reachable(): Promise<string> {
	const path = socketPath();
	try {
		(await PierClient.connect(path)).close();
		return path;
	} catch (error) {
		throw new Error(`No pier daemon on ${path}: start one with \`pier daemon\``, { cause: error });
	}
}

async function daemon(): Promise<number> {
	const log = (message: string) => console.error(`${new Date().toISOString()} ${message}`);
	// Read first, so a mistake in any of them stops the daemon before it does anything.
	const configFile = configPath();
	const config = await readConfig(configFile);
	const model = defaultModel(config);
	const thinkingLevel = defaultThinkingLevel(config);
	const maxTurns = defaultMaxTurns(config);
	const state = stateDir();
	const skills = skillPaths(config);
	await mkdir(state, { recursive: true, mode: 0o700 });
	// pi-claude-code runs Claude Code in the conversation's directory (ConversationDirectories),
	// and in this process's otherwise, telling the model about it, git status included. The
	// state directory says nothing about any project.
	process.chdir(state);
	// Before the store is touched: opening it migrates it, under a daemon that may not read
	// the result. `startDaemon` claims the socket too, but after the storage it's given is open.
	const socket = socketPath();
	if (await daemonAnswers(socket)) throw new Error(`A pier daemon is already listening on ${socket}`);
	const store = join(state, "pier.sqlite");
	const newer = newerStoreHint(store);
	if (newer !== undefined) throw new Error(newer);
	// Before this pier's Durable migrates the store, which the pier before can't then read.
	const backup = backupBeforeUpgrade(store);
	if (backup !== undefined) log(upgradeLine(backup));
	// The base of every tool call's variables: the login shell's, read once, as a new terminal gets them.
	const shell = loginShell();
	const login = await probeLoginEnvironment(shell);
	const models = await ModelRuntime.create({ allowModelNetwork: false, refreshOnCreate: false });
	models.registerNativeProvider(await loadClaudeCodeProvider());
	// Before `startDaemon` checks the model: the default may be one only Claude Code knows yet.
	const unrefreshed = await refreshClaudeCodeModels(models);
	const offered = models.getModels(CLAUDE_CODE_PROVIDER).map((entry) => entry.id);
	log(
		unrefreshed === undefined
			? `Claude Code's models: ${offered.join(" ")}`
			: `Claude Code's models: couldn't ask (${unrefreshed}), so the last answer, or pi-claude-code's own list: ${offered.join(" ")}`,
	);
	if (model.provider === CLAUDE_CODE_PROVIDER && !offered.includes(model.modelId)) {
		throw new Error(
			`No model ${model.provider}/${model.modelId}: Claude Code doesn't offer it. Update Claude Code (\`claude --version\`), or set another model in ${configFile}`,
		);
	}
	const running = await startDaemon({
		socketPath: socket,
		storage: await openNodeSqliteStorage(store),
		models,
		model,
		thinkingLevel,
		...(maxTurns === undefined ? {} : { maxTurns }),
		extensions: [createPrompt(), createSkills({ paths: skills })],
		environment: {
			login,
			...(config.tools?.variables === undefined ? {} : { settings: config.tools.variables }),
			...(config.tools?.timeout === undefined ? {} : { timeoutSeconds: config.tools.timeout }),
			...(config.tools?.projectWait === undefined ? {} : { projectWaitMs: config.tools.projectWait * 1000 }),
			credentials: new Credentials({
				credentials: credentialsOf(config),
				// Beside the socket, in the daemon's private runtime directory.
				runtimeDir: join(dirname(socketPath()), "credentials"),
				log,
			}),
		},
		log,
	});
	const kept = Object.keys(login).filter((name) =>
		BASE_VARIABLES.some((entry) => (typeof entry === "string" ? entry === name : entry.test(name))),
	);
	log(`tools' base: ${shell}'s login environment, ${kept.length} of ${Object.keys(login).length} variables kept`);
	log(`config ${configFile}: ${describeConfig(config)}`);
	log(`storage ${store}`);
	log(`skills ${skills.length === 0 ? "(none beyond projects')" : skills.join(" ")}`);
	const stop = () => void running.close();
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);
	await running.closed;
	return 0;
}

/**
 * Put back the copy of the store made before the last upgrade this pier can read, after
 * going back to an older pier. Refuses while a daemon answers: it holds the store open.
 */
async function restoreStore(): Promise<number> {
	const socket = socketPath();
	if (await daemonAnswers(socket)) {
		throw new Error(`a pier daemon is running (${socket}): stop it first (systemctl --user stop pier)`);
	}
	const store = join(stateDir(), "pier.sqlite");
	const { from, replaced } = restore(store);
	console.log(`Restored ${store} from ${from.path} (schema ${from.schema}).`);
	if (replaced !== undefined) console.log(`The store it replaced is kept at ${replaced}.`);
	console.log("Start the daemon again (systemctl --user start pier).");
	return 0;
}

main(process.argv.slice(2)).then(
	(code) => process.exit(code),
	(error: unknown) => {
		console.error(`pier: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	},
);
