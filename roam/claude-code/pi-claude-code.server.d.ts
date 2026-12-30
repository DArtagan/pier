// What the plugin takes from pi-claude-code's bundle (scripts/roam/bundle.ts).
import type { Api, Model, Provider } from "@earendil-works/pi-roam/v1";

/** A model as Claude Code lists it. */
export interface DiscoveredClaudeModel {
	value: string;
	resolvedModel?: string;
	displayName: string;
	description: string;
	supportsEffort?: boolean;
	supportedEffortLevels?: ("low" | "medium" | "high" | "xhigh" | "max")[];
	supportsAdaptiveThinking?: boolean;
}

export interface ClaudeStatus {
	available: boolean;
	loggedIn: boolean;
	subscription: boolean;
	plan?: string;
	detail?: string;
	/** Whether it says nothing of the login, only that asking failed. */
	diagnostic?: boolean;
}

type Env = Record<string, string | undefined>;

export function getClaudeStatus(env?: Env, signal?: AbortSignal): Promise<ClaudeStatus>;
export function discoverClaudeModels(env?: Env, signal?: AbortSignal): Promise<DiscoveredClaudeModel[]>;
export function modelFromDiscovery(row: DiscoveredClaudeModel): Model<Api>;
export function createClaudeCodeProvider(): Provider;
/** Close the warm Claude Code processes of one provider session, or all of them. */
export function closeClaudeProcesses(sessionId?: string): Promise<void>;
/** Remove the files its requests wrote (runtime.ts). */
export function removeFiles(): void;
/** Run `run` with `path` as the directory Claude Code is started in. */
export function inDirectory<T>(path: string, run: () => T): T;
