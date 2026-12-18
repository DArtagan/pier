// The daemon's configuration file: where it is, what it may hold, that it's JSON in YAML's
// syntax, and that its published schema is the one it's checked with.
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderSchemas } from "../scripts/generate-schemas.ts";
import { configPath, describeConfig, parseConfig, readConfig } from "../src/host/config.ts";
import { defaultModel, defaultThinkingLevel } from "../src/host/defaults.ts";
import { skillPaths } from "../src/host/paths.ts";

describe("configPath", () => {
	it("is $PIER_CONFIG, else config.yaml in $XDG_CONFIG_HOME/pier", () => {
		expect(configPath({ PIER_CONFIG: "/etc/pier.yaml", XDG_CONFIG_HOME: "/x" })).toBe("/etc/pier.yaml");
		expect(configPath({ XDG_CONFIG_HOME: "/x" })).toBe("/x/pier/config.yaml");
		expect(configPath({})).toMatch(/\/\.config\/pier\/config\.yaml$/u);
	});
});

describe("readConfig", () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "pier-config-"));
	});
	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("is empty when there's no file", async () => {
		expect(await readConfig(join(dir, "config.yaml"))).toEqual({});
	});

	it("reads every setting", async () => {
		const path = join(dir, "config.yaml");
		await writeFile(
			path,
			[
				"# pier's configuration",
				"model: claude-code/claude-sonnet-5-5",
				"thinking: medium",
				"skills:",
				"  - /nix/store/a/share/skills/ketch",
				"tools:",
				"  variables:",
				"    GIT_CONFIG_GLOBAL: /home/will/.config/git/config-agent",
				"    PAGER: cat",
				"  timeout: 600",
				"",
			].join("\n"),
		);
		expect(await readConfig(path)).toEqual({
			model: "claude-code/claude-sonnet-5-5",
			thinking: "medium",
			skills: ["/nix/store/a/share/skills/ketch"],
			tools: { variables: { GIT_CONFIG_GLOBAL: "/home/will/.config/git/config-agent", PAGER: "cat" }, timeout: 600 },
		});
	});
});

describe("parseConfig", () => {
	const refused = (text: string, message: RegExp) => expect(() => parseConfig(text, "/c.yaml")).toThrow(message);

	it("takes an empty file, or one of comments, as empty", () => {
		expect(parseConfig("", "/c.yaml")).toEqual({});
		expect(parseConfig("# nothing yet\n", "/c.yaml")).toEqual({});
	});

	it("refuses what isn't YAML, naming the file and the line", () => {
		refused("tools: [", /^\/c\.yaml isn't YAML pier reads: .*\(line 1\)/u);
		refused("model: a/b\nmodel: c/d", /Map keys must be unique \(line 2\)/u);
	});

	// Will, 2026-12-18: YAML for people to write, JSON to check, as upstream's files are.
	it("reads JSON only: no tags, aliases or anchors, no keys but strings", () => {
		refused("model: !!binary aGk=", /a tag \(tag:yaml\.org,2002:binary\) \(line 1\)/u);
		refused("skills: !!set {/a}", /a tag \(tag:yaml\.org,2002:set\)/u);
		refused("x: &shared {timeout: 5}\ntools: *shared", /an anchor \(&shared\)/u);
		refused("? [a]\n: b", /a key that isn't a string/u);
	});

	it("reads a plain scalar as JSON does: a string unless it's true, false, null or a number", () => {
		// YAML 1.1's yes, octal, hex, .inf and dates stay strings, so the schema sees what was written.
		const variables = (text: string) => parseConfig(`tools: { variables: { V: ${text} } }`, "/c.yaml").tools?.variables;
		for (const text of ["yes", "on", "0x10", "0o17", ".inf", "2026-12-18", "~foo"]) {
			expect(variables(text)).toEqual({ V: text });
		}
		refused("tools: { maxTurns: 0x10 }", /\/tools\/maxTurns/u);
		expect(parseConfig("tools: { maxTurns: 16, projectWait: 2.5 }", "/c.yaml").tools).toEqual({
			maxTurns: 16,
			projectWait: 2.5,
		});
	});

	it("refuses what doesn't fit, naming the file and the field", () => {
		refused("- a list", /^\/c\.yaml doesn't fit pier's configuration: \/ expected object/u);
		// A misspelt key isn't silently ignored.
		refused("modle: faux/faux-1", /\/modle unknown field/u);
		refused("thinking: HIGH", /\/thinking/u);
		refused("model: opus", /\/model/u);
		refused("skills: [share/skills/ketch]", /\/skills\/0/u);
		refused("tools: { timeout: 0 }", /\/tools\/timeout expected > 0/u);
		refused("tools: { shell: zsh }", /\/tools\/shell unknown field/u);
	});

	it("closes YAML's implicit types: a value that parses as a number or boolean isn't a string", () => {
		// `PAGER: 1.10` would quietly become "1.1"; it must be quoted.
		refused("tools: { variables: { VERSION: 1.10 } }", /\/tools\/variables\/VERSION expected string/u);
		refused("tools: { variables: { ENABLED: true } }", /\/tools\/variables\/ENABLED expected string/u);
		expect(parseConfig('tools: { variables: { VERSION: "1.10" } }', "/c.yaml").tools?.variables).toEqual({
			VERSION: "1.10",
		});
	});
});

describe("the published schema", () => {
	it("is the file the script renders (npm run generate:schemas)", () => {
		for (const [file, text] of renderSchemas()) {
			expect(readFileSync(new URL(`../schemas/${file}`, import.meta.url), "utf8"), file).toBe(text);
		}
	});
});

describe("what the daemon runs with", () => {
	const config = parseConfig("model: faux/faux-2\nthinking: low\nskills: [/from/config]\n", "/c.yaml");

	it("is the configuration's, whatever variables are set: only PIER_CONFIG, PIER_SOCKET and PIER_STATE_DIR are read", () => {
		const before = { ...process.env };
		try {
			Object.assign(process.env, { PIER_MODEL: "faux/faux-1", PIER_THINKING: "off", PIER_SKILLS: "/from/env" });
			expect(defaultModel(config)).toEqual({ provider: "faux", modelId: "faux-2" });
			expect(defaultThinkingLevel(config)).toBe("low");
			expect(skillPaths(config)).toEqual(["/from/config"]);
		} finally {
			for (const name of ["PIER_MODEL", "PIER_THINKING", "PIER_SKILLS"]) {
				if (before[name] === undefined) delete process.env[name];
				else process.env[name] = before[name];
			}
		}
	});

	it("is said, for the log, without the tools' variables' values", () => {
		expect(describeConfig({})).toBe("(empty)");
		expect(describeConfig({ ...config, tools: { variables: { GH_TOKEN: "secret" }, timeout: 600 } })).toBe(
			"model faux/faux-2, thinking low, skills /from/config, tools.variables GH_TOKEN, tools.timeout 600s",
		);
	});
});
