// The Claude Code plugin's contract (roam/claude-code/contract.ts), as far as the client uses
// it. `package.json`'s `imports` names both: these types for the compiler, whose build takes
// nothing from outside `src/`, and the contract itself for Node and the bundle.
import type { ModelProvider } from "@earendil-works/pi-roam/v1/providers";

/** Its models: a model provider of the plugin's own kind. */
export declare const ClaudeModels: { readonly name: string; readonly contract: (typeof ModelProvider)["contract"] };
/** The provider's name in pi: `claude-code`. */
export declare const CLAUDE_CODE: string;
