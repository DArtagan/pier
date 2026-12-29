// `pier daemon` asks Claude Code which models it offers before it starts, and refuses a
// default Claude Code doesn't offer, naming the likely cause. The real CLI, as systemd
// starts it, with a fake Claude Code (`fake-claude.ts`): nothing here reaches Claude.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ListedModel, writeFakeClaude } from "./fake-claude.ts";

const cli = resolve(import.meta.dirname, "..", "src", "host", "cli.ts");
let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "pier-daemon-models-"));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

/** Start the daemon with Claude Code listing `models`; stop it once it listens. Its exit code and output. */
async function daemon(models: readonly ListedModel[] | "fail"): Promise<{ code: number | null; output: string }> {
	const claude = await writeFakeClaude(dir, models);
	return new Promise((done) => {
		const child = spawn(process.execPath, [cli, "daemon"], {
			env: {
				...process.env,
				PIER_STATE_DIR: join(dir, "state"),
				PIER_SOCKET: join(dir, "pier.sock"),
				PIER_CONFIG: join(dir, "no-config.yaml"),
				PI_CLAUDE_CODE_COMMAND: claude,
				PI_CODING_AGENT_DIR: join(dir, "agent"),
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		let output = "";
		const read = (chunk: Buffer) => {
			output += chunk;
			if (output.includes("listening on")) child.kill("SIGTERM");
		};
		child.stdout.on("data", read);
		child.stderr.on("data", read);
		child.once("exit", (code) => done({ code, output }));
	});
}

describe("the daemon's models", () => {
	it("are what Claude Code offers, the default among them", async () => {
		const { output } = await daemon([
			{ value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "Opus 5.6" },
		]);
		expect(output).toMatch(/Claude Code's models: .*claude-opus-5-6/u);
		expect(output).toContain("listening on");
	});

	it("refuse a default Claude Code doesn't offer, and say to update it", async () => {
		const { code, output } = await daemon([
			{ value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus", description: "Opus 5.5" },
		]);
		expect(code).toBe(1);
		expect(output).toContain("No model claude-code/claude-opus-5-6: Claude Code doesn't offer it. Update Claude Code");
		expect(output).not.toContain("listening on");
	});

	it("say why Claude Code couldn't be asked, and fall back to pi-claude-code's own list", async () => {
		const { code, output } = await daemon("fail");
		expect(output).toMatch(/Claude Code's models: couldn't ask \(Claude Code model discovery failed/u);
		// pi-claude-code's own list has no Opus 5.6 yet, so the default stops the daemon.
		expect(code).toBe(1);
		expect(output).toContain("No model claude-code/claude-opus-5-6");
	});
});
