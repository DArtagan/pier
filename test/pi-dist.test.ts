// pier loads some files of its dependencies by path, because what they hold isn't
// exported: pi-coding-agent's theme from its dist/ (src/host/pi-dist.ts), and
// pi-claude-code's provider from its src/, through jiti (src/layer/claude-code.ts). A
// release that moves or renames one compiles, and breaks pier when it starts. This
// loads each and checks the names pier takes from it, and that nothing else in src/
// resolves a file inside a package.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { importPiDist, PI_DIST_IMPORTS, type PiDistFile } from "../src/host/pi-dist.ts";
import { loadClaudeCodeProvider } from "../src/layer/claude-code.ts";

const root = resolve(import.meta.dirname, "..");

/** The files that may resolve a path inside a package, each for the reason above. */
const ALLOWED = new Set([join("src", "host", "pi-dist.ts"), join("src", "layer", "claude-code.ts")]);

describe("files loaded by path", () => {
	it.each(Object.entries(PI_DIST_IMPORTS))("pi-coding-agent's %s has %j", async (file, names) => {
		const module = await importPiDist(file as PiDistFile);
		for (const name of names) expect(module[name], `${file} has no ${name}`).toBeDefined();
	});

	it("pi-claude-code's provider loads, and streams", async () => {
		const provider = await loadClaudeCodeProvider();
		expect(typeof provider.streamSimple).toBe("function");
	});

	it("are the only ones src/ loads", () => {
		const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" })
			.filter((name) => name.endsWith(".ts"))
			.map((name) => join("src", name))
			.filter((name) => !ALLOWED.has(name));
		const reaching = files.filter((name) => {
			const code = readFileSync(join(root, name), "utf8")
				.split("\n")
				.filter((line) => !line.trimStart().startsWith("//"))
				.join("\n");
			return /\/dist\/|import\.meta\.resolve\(|\.resolve\(["'][^"']*\/package\.json/u.test(code);
		});
		expect(reaching).toEqual([]);
	});
});
