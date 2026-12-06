// The files pier imports from pi-coding-agent's `dist/` by path, because what they hold
// isn't exported from its entry (`todos/upstream.md`, "pi: export the theme controller
// and theme"). Workaround: a pi release that moves or renames one breaks the client at
// run time, not at compile time, so they're listed here, each with the names pier uses,
// and `test/pi-dist.test.ts` loads every one and checks those names are there.
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Each file, relative to pi-coding-agent's `dist/`, and the names pier takes from it. */
export const PI_DIST_IMPORTS = {
	"modes/interactive/theme/theme.js": ["theme", "stopThemeWatcher"],
	"modes/interactive/theme/theme-controller.js": ["InteractiveThemeController"],
} as const;

export type PiDistFile = keyof typeof PI_DIST_IMPORTS;

const dist = dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));

/** Import one of the listed files from the pi-coding-agent pier depends on. */
export function importPiDist(file: PiDistFile): Promise<Record<string, unknown>> {
	return import(pathToFileURL(join(dist, file)).href);
}
