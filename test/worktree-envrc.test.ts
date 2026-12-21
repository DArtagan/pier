// A new git worktree's .envrc, which direnv blocks though it's the file allowed in the
// repository's main checkout: pier allows it when another worktree of the same repository
// holds it byte for byte, allowed there, and never otherwise. Real git and direnv, in a
// home and an allow list of the test's own.
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findExecutable, ProjectEnvironments } from "../src/layer/environment.ts";

const tools = ["git", "direnv"].every((name) => findExecutable(name, [process.env.PATH]) !== undefined);

describe.skipIf(!tools)("a worktree's .envrc", () => {
	let dir: string;
	let env: Record<string, string>;
	let logged: string[];
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "pier-worktree-envrc-"));
		await mkdir(join(dir, "home"));
		env = {
			PATH: process.env.PATH ?? "",
			HOME: join(dir, "home"),
			// direnv's allow list, and git's config: the test's own, never the user's.
			XDG_DATA_HOME: join(dir, "data"),
			XDG_CONFIG_HOME: join(dir, "config"),
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_CONFIG_NOSYSTEM: "1",
		};
		logged = [];
	});
	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	const sh = (cwd: string, command: string, ...args: string[]) => {
		const ran = spawnSync(command, args, { cwd, env, encoding: "utf8" });
		if (ran.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${ran.stderr}`);
		return ran.stdout;
	};
	/** A repository with `.envrc` committed, and a linked worktree of it at `.worktrees/wt`. */
	async function repository(name = "repo", envrc = "export FROM_ENVRC=committed\n"): Promise<string> {
		const repo = join(dir, name);
		await mkdir(repo);
		sh(repo, "git", "init", "-q");
		await writeFile(join(repo, ".envrc"), envrc);
		sh(repo, "git", "add", ".envrc");
		sh(repo, "git", "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qm", "init");
		sh(repo, "git", "worktree", "add", "-q", "-b", "wt", join(repo, ".worktrees", "wt"));
		return repo;
	}
	const projects = () => new ProjectEnvironments({ login: env, log: (message) => logged.push(message) });

	it("is allowed when the main checkout's same file is allowed, and its variables arrive", async () => {
		const repo = await repository();
		sh(repo, "direnv", "allow", ".");
		const worktree = join(repo, ".worktrees", "wt");
		const project = await projects().get(worktree, 30_000);
		expect(project.status).toBe("ready");
		expect(project.variables.FROM_ENVRC).toBe("committed");
		expect(logged.some((line) => line.includes(`same file is allowed at ${join(repo, ".envrc")}`))).toBe(true);
	});

	it("is allowed from a directory below the worktree's root too", async () => {
		const repo = await repository();
		sh(repo, "direnv", "allow", ".");
		const below = join(repo, ".worktrees", "wt", "src");
		await mkdir(below);
		expect((await projects().get(below, 30_000)).variables.FROM_ENVRC).toBe("committed");
	});

	it("stays blocked when the worktree's file was changed", async () => {
		const repo = await repository();
		sh(repo, "direnv", "allow", ".");
		const worktree = join(repo, ".worktrees", "wt");
		await writeFile(join(worktree, ".envrc"), "export FROM_ENVRC=changed-in-the-worktree\n");
		expect((await projects().get(worktree, 30_000)).status).toBe("blocked");
	});

	it("stays blocked when no other worktree has the file allowed", async () => {
		const repo = await repository();
		expect((await projects().get(join(repo, ".worktrees", "wt"), 30_000)).status).toBe("blocked");
	});

	it("stays blocked when it was denied in the worktree", async () => {
		const repo = await repository();
		sh(repo, "direnv", "allow", ".");
		const worktree = join(repo, ".worktrees", "wt");
		sh(worktree, "direnv", "deny", ".");
		expect((await projects().get(worktree, 30_000)).status).toBe("blocked");
	});

	it("stays blocked when the same file is allowed only in another repository", async () => {
		const other = await repository("other");
		sh(other, "direnv", "allow", ".");
		const repo = await repository("repo");
		expect((await projects().get(join(repo, ".worktrees", "wt"), 30_000)).status).toBe("blocked");
	});

	it("stays blocked in a directory that isn't in a repository", async () => {
		const plain = join(dir, "plain");
		await mkdir(plain);
		await writeFile(join(plain, ".envrc"), "export FROM_ENVRC=committed\n");
		expect((await projects().get(plain, 30_000)).status).toBe("blocked");
	});
});
