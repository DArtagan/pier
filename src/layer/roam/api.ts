// What the terminal client takes of Pi Roam's `/v1` API: its contracts, and Chord's host,
// which holds them. The one module of `src/` that imports Roam: Roam is a development
// dependency, React and all, so the build puts a bundle of what this names in its place
// (`scripts/roam/bundle-api.ts`), of the version `package.json` pins. A server of another
// version may refuse its contracts, so the two are updated together.
export {
	ArchivedList,
	type Context,
	type Ctx,
	createHost,
	type Host,
	idOf,
	isChordError,
	LINK_PROTOCOL,
	MyMarks,
	type NativeWatchable,
	PI_WORKSPACE,
	type Reference,
	RolePlaces,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WebSocketLike,
	type WithTicks,
	Workspace,
	type WorkspaceId,
	webSocketLink,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
export { Project } from "@earendil-works/pi-roam/v1/coding";
export { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
export {
	type ConversationKey,
	INPUT_ENTRY,
	inputAuthor,
	type ModelChoice,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
export {
	builtInModelProviders,
	CompatibleKind,
	type ModelInfo,
	ModelProvider,
	SessionModels,
} from "@earendil-works/pi-roam/v1/providers";
export {
	AgentConversation,
	AgentKind,
	ReadAt,
	SessionDefaultsKind,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
export { CLAUDE_CODE, ClaudeModels } from "#claude-code-models";
