// The login shell's environment, as the environment contract's base reads it: a bash login
// shell, run in a home of the test's own (HOME is the only way to point it at other
// startup files), so the user's own are never read.
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loginShellStart, probeLoginEnvironment } from "../src/layer/environment.ts";

const bash = spawnSync("sh", ["-c", "command -v bash"], { encoding: "utf8" }).stdout.trim();

describe.skipIf(bash === "")("the login shell's environment", () => {
	let home: string;
	beforeEach(async () => {
		home = await mkdtemp(join(tmpdir(), "pier-login-"));
	});
	afterEach(async () => {
		await rm(home, { recursive: true, force: true });
	});

	/** What a terminal would start bash with, in `home`: the test's own PATH, so bash and env are found. */
	const start = (extra: Record<string, string> = {}) => ({
		...loginShellStart(bash, { PATH: process.env.PATH, LANG: "C.UTF-8" }),
		HOME: home,
		...extra,
	});

	it("starts the shell with a terminal's few variables, never the daemon's others", () => {
		const picked = loginShellStart(bash, {
			PATH: "/bin",
			ZDOTDIR: "/z",
			XDG_CONFIG_HOME: "/x",
			SSH_AUTH_SOCK: "/agent",
			DBUS_SESSION_BUS_ADDRESS: "unix:path=/bus",
			PIER_CONFIG: "/c.yaml",
		});
		expect(Object.keys(picked).sort()).toEqual([
			"HOME",
			"LOGNAME",
			"PATH",
			"SHELL",
			"USER",
			"XDG_CONFIG_HOME",
			"ZDOTDIR",
		]);
		expect(picked.SHELL).toBe(bash);
	});

	it("reads what the interactive startup file sets, as a terminal has it, and ignores what it prints", async () => {
		// .bash_profile sources .bashrc, as most do; .bashrc says hello on its standard output.
		await writeFile(join(home, ".bash_profile"), "export FROM_PROFILE=profile\n[ -f ~/.bashrc ] && . ~/.bashrc\n");
		await writeFile(
			join(home, ".bashrc"),
			'case $- in *i*) export FROM_RC=interactive ;; esac\necho "Welcome! FROM_PROFILE=fake"\n',
		);
		const env = await probeLoginEnvironment(bash, 10_000, start());
		expect(env.FROM_PROFILE).toBe("profile");
		expect(env.FROM_RC).toBe("interactive");
		expect(env.HOME).toBe(home);
	});

	it("falls back to a login shell when the interactive one fails", async () => {
		await writeFile(join(home, ".bash_profile"), "export FROM_PROFILE=profile\ncase $- in *i*) exit 3 ;; esac\n");
		const env = await probeLoginEnvironment(bash, 10_000, start());
		expect(env.FROM_PROFILE).toBe("profile");
	});

	it("falls back when the interactive one waits for input, and kills it at the deadline", async () => {
		// An interactive shell that reads stdin, or waits on a prompt, would hang a daemon's start.
		await writeFile(
			join(home, ".bash_profile"),
			"export FROM_PROFILE=profile\ncase $- in *i*) sleep 30 & wait ;; esac\n",
		);
		const started = performance.now();
		const env = await probeLoginEnvironment(bash, 1_000, start());
		expect(env.FROM_PROFILE).toBe("profile");
		expect(performance.now() - started).toBeLessThan(5_000);
		// Its whole process group went at the deadline: nothing it started outlives it.
		const left = spawnSync("pgrep", ["-f", "sleep 30"], { encoding: "utf8" }).stdout.trim();
		const ours = left.split("\n").filter(
			(pid) =>
				pid !== "" &&
				spawnSync("cat", [`/proc/${pid}/environ`])
					.stdout.toString()
					.includes(home),
		);
		expect(ours).toEqual([]);
	});

	it("says why when neither works", async () => {
		await writeFile(join(home, ".bash_profile"), "exit 7\n");
		await expect(probeLoginEnvironment(bash, 5_000, start())).rejects.toThrow(
			/didn't give its environment: as interactive login: exit 7.*; as login: exit 7/u,
		);
	});
});
