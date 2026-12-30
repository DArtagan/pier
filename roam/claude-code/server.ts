// Claude Code's models on Roam's server: what `claude` says of its login and which models it
// offers, asked at start, every four hours and by Refresh models. The last list is kept, so a
// `claude` that can't answer leaves the models as they were.
import {
	type Api,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	defineFacet,
	EpochMs,
	epochOf,
	invalid,
	type JsonValue,
	type Model,
	method,
	NO_TIME,
	obj,
	oneOf,
	opt,
	reportError,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	ModelsRefreshedAt,
	PromptCache,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	CheckSchedule,
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { CLAUDE_CODE, ClaudeModels, Problem, withRow } from "./contract.ts";
import {
	type DiscoveredClaudeModel,
	discoverClaudeModels,
	getClaudeStatus,
	modelFromDiscovery,
} from "./pi-claude-code.server.js";
import { claudeCode } from "./plugin.ts";

const CHECK_MS = 4 * 60 * 60_000;
/** After a check that got no answer. */
const RETRY_MS = 5 * 60_000;
/**
 * How long one check may take. pi-claude-code's discovery can wait for good: it listens for
 * Claude Code's exit only once its output has ended, and misses one that came first.
 */
const DEADLINE_MS = 30_000;

/** What pi-claude-code reads of a model Claude Code lists. */
const ROW = {
	value: str(),
	resolvedModel: opt(str()),
	displayName: str(),
	description: str(),
	supportsEffort: opt(bool()),
	supportedEffortLevels: opt(arr(oneOf("low", "medium", "high", "xhigh", "max"))),
	supportsAdaptiveThinking: opt(bool()),
};
const Row = obj(ROW);

const FoundNow = obj({ rows: arr(Row), at: EpochMs, loggedOut: bool(), plan: str(), problem: Problem });

const Found = claudeCode.document("found", {
	version: 1,
	schema: FoundNow,
	initial: () => ({ rows: [], at: NO_TIME, loggedOut: false, plan: "", problem: "" }),
	persist: true,
	checkpointWhen: () => true,
});

/** `claude` on this machine: one object, whatever holds it. */
const Command = claudeCode.local("command", {
	version: 1,
	params: {},
	members: {
		found: obj({ loggedOut: bool(), plan: str(), problem: Problem }),
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		definition: method(obj({ model: ModelId }), unknown()),
		check: method(obj({})),
	},
});

const PromptCacheValue = claudeCode.thingValue(ClaudeModels, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** `row` with the fields that are stored, and no others. */
function stored(row: DiscoveredClaudeModel): Static<typeof Row> {
	return Object.fromEntries(
		Object.keys(ROW).flatMap((key) => {
			const value = row[key as keyof DiscoveredClaudeModel];
			return value === undefined ? [] : [[key, value]];
		}),
	) as Static<typeof Row>;
}

/** The models of `rows`, each once: Claude Code lists some under two names, as `opus` and `opus[1m]`. */
function modelsOf(rows: readonly Static<typeof Row>[]): Model<Api>[] {
	const models = new Map<string, Model<Api>>();
	for (const row of rows as readonly DiscoveredClaudeModel[]) {
		const model = modelFromDiscovery(row);
		if (!models.has(model.id)) models.set(model.id, withRow(model, row));
	}
	return [...models.values()];
}

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default defineFacet((host, self) => {
	host.serve(Command, (_params, object) => {
		const found = object.document(Found);
		const schedule = new CheckSchedule();
		schedule.dueAt(0);
		const ended = new AbortController();

		/** Ask `claude` for its login, then its models, and keep the answer. */
		const check = async (): Promise<void> => {
			const signal = AbortSignal.any([ended.signal, AbortSignal.timeout(DEADLINE_MS)]);
			// The deadline holds though pi-claude-code doesn't settle.
			const { promise: late, reject } = Promise.withResolvers<never>();
			signal.addEventListener("abort", () => reject(new Error(`claude gave no answer within ${DEADLINE_MS / 1000} s`)));
			late.catch(() => {});
			let next: Partial<Static<typeof FoundNow>>;
			try {
				const status = await Promise.race([getClaudeStatus(process.env, signal), late]);
				const loggedOut = status.available && !status.loggedIn && status.diagnostic !== true;
				if (status.loggedIn) {
					const rows = await Promise.race([discoverClaudeModels(process.env, signal), late]);
					next = {
						rows: rows.map(stored),
						at: epochOf(Date.now()),
						loggedOut: false,
						plan: status.plan ?? "",
						problem: "",
					};
				} else next = { loggedOut, problem: status.detail ?? "claude isn't logged in" };
			} catch (error) {
				if (ended.signal.aborted) return;
				next = { problem: `Couldn't ask claude for its models: ${textOf(error)}` };
			}
			await object.tx(async (tx) => void Object.assign(await tx.draft(found), next), BACKGROUND_CONTEXT);
			schedule.dueIn(next.problem === "" ? CHECK_MS : RETRY_MS);
		};
		// One at a time: a Refresh during a check takes that check's answer.
		let running: Promise<void> | undefined;
		const checked = () => {
			running ??= check().finally(() => {
				running = undefined;
			});
			return running;
		};
		object.open(
			async () => {},
			() => ended.abort(),
		);
		object.onLive((ctx) =>
			schedule.run(() => checked().catch((error: unknown) => reportError("claude-code: a check", error, ctx)), ctx),
		);
		return {
			found: object.derive([found], ([{ loggedOut, plan, problem }]) => ({ loggedOut, plan, problem })),
			rows: modelRows(
				object,
				object.derive([found], ([{ rows }]): ModelInfo[] => modelsOf(rows).map(modelInfo)),
			),
			refreshedAt: object.derive(
				[found],
				([{ at }]): ModelsRefreshedAt => (at === NO_TIME ? { kind: "never" } : { kind: "refreshed", at }),
			),
			definition: async ({ model }) => {
				const definition = modelsOf(found.value.rows).find(({ id }) => id === model);
				return definition === undefined ? null : modelDefinition(definition);
			},
			check: async () => {
				await checked();
				return null;
			},
		};
	});

	thingServer(host, ClaudeModels, {
		values: [PromptCacheValue],
		implement: ({ thing, self: object }) => {
			const command = object.get(Command, {});
			const promptCache = PromptCacheValue.at(object, thing);
			return {
				problem: object.derive([command.found], ([{ problem }]) => problem),
				plan: object.derive([command.found], ([{ plan }]) => plan),
				info: object.derive(
					[command.found],
					([{ loggedOut }]): ModelProviderInfo => ({
						providerType: CLAUDE_CODE,
						providerName: "Claude Code",
						method: "oauth",
						status: loggedOut ? "signInAgain" : "signedIn",
						catalog: { kind: "listed" },
					}),
				),
				models: object.list("models", command.rows).value,
				modelsRefreshedAt: command.refreshedAt,
				// The login is claude's: nothing to give, and pi-ai wants a key named. pi-claude-code
				// checks the login itself before a request, and says what to do when there's none.
				authorize: async () => ({ auth: { apiKey: "external-process" }, source: "Claude Code" }),
				signInAgain: async () => {
					throw invalid("args", "Run `claude auth login` in a terminal on this machine");
				},
				refreshModels: (_args, ctx) => command.check({}, ctx),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
	});
	self.contribute(ModelDefinitions, [
		{
			kind: ClaudeModels.name,
			definition: async (_thing, model, ctx) =>
				((await (await ctx.get(Command, {})).definition({ model }, ctx)) ?? undefined) as JsonValue | undefined,
		},
	]);
});
