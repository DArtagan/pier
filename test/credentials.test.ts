/** biome-ignore-all lint/suspicious/noTemplateCurlyInString: tool commands are shell, where ${NAME:-x} is shell's */
// Credentials, offline: grants, the git configuration a token brings, redaction, the
// configuration's schema, and an SSH key used through the daemon's agent against a
// throwaway sshd on loopback, which must refuse a host the key isn't restricted to.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { appendFile, chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { credentialsOf, parseConfig } from "../src/host/config.ts";
import { type Credential, Credentials, grants, redact } from "../src/layer/credentials.ts";

const sshd = spawnSync("sh", ["-c", "command -v sshd"], { encoding: "utf8" }).stdout.trim();

describe("credentials", () => {
	let dir: string;
	const started: Credentials[] = [];
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "pier-credentials-"));
	});
	const servers: ChildProcess[] = [];
	afterEach(async () => {
		for (const server of servers.splice(0)) server.kill();
		await Promise.all(started.splice(0).map((made) => made.close()));
		await rm(dir, { recursive: true, force: true });
	});

	async function token(value: string): Promise<string> {
		const file = join(dir, "token");
		await writeFile(file, `${value}\n`, { mode: 0o600 });
		return file;
	}
	function credentials(byName: Record<string, Credential>): Credentials {
		const made = new Credentials({ credentials: byName, runtimeDir: join(dir, "run") });
		started.push(made);
		return made;
	}

	it("grants everywhere, or in a directory and under it, never beside it", () => {
		expect(grants("everywhere", "/anywhere")).toBe(true);
		expect(grants(["/r/vulcanus"], "/r/vulcanus")).toBe(true);
		expect(grants(["/r/vulcanus"], "/r/vulcanus/ansible")).toBe(true);
		expect(grants(["/r/vulcanus"], "/r/vulcanus-proxmox")).toBe(false);
		expect(grants(["/r/vulcanus/"], "/r")).toBe(false);
	});

	it("gives a granted token as its variables, and to git over HTTPS for its hosts, after a project's git config", async () => {
		const github = credentials({
			github: {
				kind: "token",
				file: await token("github_pat_secret"),
				variables: ["GH_TOKEN", "GITHUB_TOKEN"],
				git: ["github.com"],
				grant: "everywhere",
			},
		});
		const delivery = await github.deliver(dir, {
			GIT_CONFIG_COUNT: "1",
			GIT_CONFIG_KEY_0: "core.pager",
			GIT_CONFIG_VALUE_0: "cat",
		});
		expect(delivery.names).toEqual(["github"]);
		expect(delivery.secrets).toEqual([{ name: "github", value: "github_pat_secret" }]);
		expect(delivery.variables).toMatchObject({
			GH_TOKEN: "github_pat_secret",
			GITHUB_TOKEN: "github_pat_secret",
			GIT_TERMINAL_PROMPT: "0",
			GIT_CONFIG_COUNT: "5",
			GIT_CONFIG_KEY_1: "credential.https://github.com.helper",
			GIT_CONFIG_VALUE_1: "",
			GIT_CONFIG_KEY_3: "url.https://github.com/.insteadOf",
			GIT_CONFIG_VALUE_3: "git@github.com:",
		});
		// The helper reads the variable, so git's config never holds the value.
		expect(
			JSON.stringify(Object.entries(delivery.variables).filter(([name]) => name.startsWith("GIT_"))),
		).not.toContain("github_pat_secret");
	});

	it("gives git the token through its helper, and rewrites an SSH remote to HTTPS", async () => {
		const github = credentials({
			github: {
				kind: "token",
				file: await token("github_pat_secret"),
				variables: ["GH_TOKEN"],
				git: ["github.com"],
				grant: "everywhere",
			},
		});
		const { variables } = await github.deliver(dir, {});
		const env = { PATH: process.env.PATH ?? "", HOME: dir, ...variables };
		const fill = spawnSync("git", ["credential", "fill"], {
			input: "protocol=https\nhost=github.com\n\n",
			env,
			encoding: "utf8",
		});
		expect(fill.stdout).toContain("username=x-access-token\npassword=github_pat_secret\n");
		const remote = spawnSync("git", ["ls-remote", "--get-url", "git@github.com:DArtagan/pier.git"], {
			env,
			encoding: "utf8",
		});
		expect(remote.stdout.trim()).toBe("https://github.com/DArtagan/pier.git");
	});

	it("gives a token with no git hosts as its variables alone: any API's", async () => {
		const pushover = credentials({
			pushover: {
				kind: "token",
				file: await token("pushover-app-token"),
				variables: ["PUSHOVER_TOKEN"],
				git: [],
				grant: "everywhere",
			},
		});
		const delivery = await pushover.deliver(dir, {});
		expect(delivery.variables).toEqual({ PUSHOVER_TOKEN: "pushover-app-token" });
		expect(delivery.secrets).toEqual([{ name: "pushover", value: "pushover-app-token" }]);
		expect(pushover.describe(dir)).toContain("- pushover: PUSHOVER_TOKEN.");
		expect(
			credentialsOf(parseConfig("credentials: { p: { token: /t, variables: [P], grant: everywhere } }", "/c.yaml")).p,
		).toMatchObject({
			kind: "token",
			git: [],
		});
	});

	it("gives nothing where it isn't granted, and leaves out a token whose file is gone", async () => {
		const logged: string[] = [];
		const made = new Credentials({
			credentials: {
				here: { kind: "token", file: await token("t0ken-value"), variables: ["A"], git: [], grant: [join(dir, "p")] },
				gone: { kind: "token", file: join(dir, "missing"), variables: ["B"], git: [], grant: "everywhere" },
			},
			runtimeDir: join(dir, "run"),
			log: (message) => logged.push(message),
		});
		expect(await made.deliver(dir, {})).toEqual({ variables: {}, names: [], secrets: [] });
		expect((await made.deliver(join(dir, "p", "sub"), {})).names).toEqual(["here"]);
		expect(logged.some((line) => /gone: can't read/u.test(line))).toBe(true);
	});

	it("tells the model what's granted, by name, never by value", async () => {
		const made = credentials({
			github: {
				kind: "token",
				file: await token("github_pat_secret"),
				variables: ["GH_TOKEN"],
				git: ["github.com"],
				grant: "everywhere",
			},
		});
		const text = made.describe(dir) ?? "";
		expect(text).toContain("- github: GH_TOKEN; git over HTTPS for github.com");
		expect(text).not.toContain("github_pat_secret");
	});

	it("redacts every value, the longer first, and leaves short ones alone", () => {
		const secrets = [
			{ name: "short", value: "abc" },
			{ name: "inner", value: "token" },
			{ name: "outer", value: "token-and-more" },
		];
		expect(redact("a token-and-more, a token, abc", secrets)).toBe("a [redacted: outer], a [redacted: inner], abc");
	});

	describe("in the configuration", () => {
		it("takes a token and an SSH key, by file, granted everywhere or by directory", () => {
			const config = parseConfig(
				[
					"credentials:",
					"  github:",
					"    token: /run/secrets/pier/github_token",
					"    variables: [GH_TOKEN]",
					"    git: [github.com]",
					"    grant: everywhere",
					"  infrastructure:",
					"    sshKey: /run/secrets/pier/ssh_key",
					"    destinations: [root@vulcanus.forge.local, root@mini-nas.forge.local]",
					"    grant: [/home/will/repositories/vulcanus-proxmox]",
				].join("\n"),
				"/c.yaml",
			);
			expect(credentialsOf(config)).toEqual({
				github: {
					kind: "token",
					file: "/run/secrets/pier/github_token",
					variables: ["GH_TOKEN"],
					git: ["github.com"],
					grant: "everywhere",
				},
				infrastructure: {
					kind: "ssh",
					key: "/run/secrets/pier/ssh_key",
					destinations: ["root@vulcanus.forge.local", "root@mini-nas.forge.local"],
					knownHosts: [],
					grant: ["/home/will/repositories/vulcanus-proxmox"],
				},
			});
		});

		it("refuses a value in place of a file, or a credential granted nowhere", () => {
			expect(() =>
				parseConfig("credentials: { github: { value: x, variables: [GH_TOKEN], grant: everywhere } }", "/c.yaml"),
			).toThrow(/credentials\/github/u);
			expect(() =>
				parseConfig(
					"credentials: { github: { token: relative, variables: [GH_TOKEN], grant: everywhere } }",
					"/c.yaml",
				),
			).toThrow(/credentials\/github/u);
			expect(() =>
				parseConfig("credentials: { github: { token: /t, variables: [GH_TOKEN], grant: [] } }", "/c.yaml"),
			).toThrow(/credentials\/github/u);
		});
	});

	describe.skipIf(sshd === "")("an SSH key, through the daemon's agent", () => {
		/** A free loopback port. */
		async function freePort(): Promise<number> {
			return new Promise((resolve) => {
				const probe = createServer().listen(0, "127.0.0.1", () => {
					const address = probe.address();
					probe.close(() => resolve(typeof address === "object" && address !== null ? address.port : 0));
				});
			});
		}

		/**
		 * An sshd as this user on loopback, with a host key of its own, accepting `publicKey`;
		 * its host key is added to `knownHosts` under `[localhost]:<port>`.
		 */
		async function startSshd(publicKey: string, knownHosts: string): Promise<number> {
			const home = await mkdtemp(join(dir, "sshd-"));
			await chmod(dir, 0o700);
			spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(home, "host_key")]);
			await writeFile(join(home, "authorized_keys"), `${publicKey}\n`, { mode: 0o600 });
			const port = await freePort();
			const config = [
				`Port ${port}`,
				"ListenAddress 127.0.0.1",
				`HostKey ${join(home, "host_key")}`,
				`AuthorizedKeysFile ${join(home, "authorized_keys")}`,
				`PidFile ${join(home, "sshd.pid")}`,
				"StrictModes no",
				"PasswordAuthentication no",
				"KbdInteractiveAuthentication no",
				"UsePAM no",
			].join("\n");
			await writeFile(join(home, "sshd_config"), `${config}\n`);
			servers.push(spawn(sshd, ["-D", "-e", "-f", join(home, "sshd_config")], { stdio: "ignore" }));
			const hostKey = (await readFile(join(home, "host_key.pub"), "utf8")).trim().split(" ").slice(0, 2).join(" ");
			await appendFile(knownHosts, `[localhost]:${port} ${hostKey}\n`);
			await waitForPort(port);
			return port;
		}

		// The agent restricts by host key, not by name (`ssh-add -h`): so the host it must
		// refuse is a second server, with a host key of its own, that accepts the same key.
		it("signs for a destination it's restricted to, refuses another host, and keeps the key from the tool", async () => {
			const key = join(dir, "agent_key");
			spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "pier-test", "-f", key]);
			const publicKey = (await readFile(`${key}.pub`, "utf8")).trim();
			const user = userInfo().username;
			const knownHosts = join(dir, "known_hosts");
			const port = await startSshd(publicKey, knownHosts);
			const other = await startSshd(publicKey, knownHosts);
			const made = credentials({
				infrastructure: {
					kind: "ssh",
					key,
					// Another port than 22: ssh-add and known_hosts name the host `[host]:port`.
					destinations: [`${user}@[localhost]:${port}`],
					knownHosts: [knownHosts],
					grant: [dir],
				},
			});
			await made.start();
			expect(made.unavailable).toEqual(new Map());
			const delivery = await made.deliver(dir, {});
			expect(delivery.names).toEqual(["infrastructure"]);
			const socket = delivery.variables.SSH_AUTH_SOCK;
			expect(socket).toBeDefined();

			const ssh = (to: number) =>
				spawnSync(
					"ssh",
					[
						"-F",
						"none",
						"-o",
						"BatchMode=yes",
						"-o",
						"IdentitiesOnly=no",
						"-o",
						"IdentityFile=none",
						"-o",
						`UserKnownHostsFile=${knownHosts}`,
						"-o",
						"GlobalKnownHostsFile=/dev/null",
						"-p",
						String(to),
						`${user}@localhost`,
						"echo reached",
					],
					{
						env: { PATH: process.env.PATH ?? "", HOME: dir, SSH_AUTH_SOCK: socket },
						encoding: "utf8",
						timeout: 20_000,
					},
				);
			const allowed = ssh(port);
			expect(allowed.stdout.trim(), allowed.stderr).toBe("reached");
			// Another host, which would accept the key: the agent won't sign for it.
			const refused = ssh(other);
			expect(refused.stdout.trim()).not.toBe("reached");
			expect(refused.stderr).toMatch(/Permission denied/u);
			// The key itself never reaches the tool: only the socket.
			expect(JSON.stringify(delivery.variables)).not.toContain(key);
		});

		it("leaves out a destination with no known host key, and a credential with none at all", async () => {
			const key = join(dir, "agent_key");
			spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
			const logged: string[] = [];
			const made = new Credentials({
				credentials: {
					nowhere: {
						kind: "ssh",
						key,
						destinations: ["root@unknown.invalid"],
						knownHosts: [join(dir, "empty_known_hosts")],
						grant: "everywhere",
					},
				},
				runtimeDir: join(dir, "run"),
				log: (message) => logged.push(message),
			});
			started.push(made);
			await writeFile(join(dir, "empty_known_hosts"), "");
			await made.start();
			expect(made.unavailable.get("nowhere")).toMatch(/no(ne of its destinations has a)? known host key/u);
			expect((await made.deliver(dir, {})).variables.SSH_AUTH_SOCK).toBeUndefined();
		});
	});
});

async function waitForPort(port: number): Promise<void> {
	const { connect } = await import("node:net");
	for (let tries = 0; tries < 100; tries++) {
		// biome-ignore lint/performance/noAwaitInLoops: polling until sshd listens
		const open = await new Promise<boolean>((resolve) => {
			const socket = connect(port, "127.0.0.1");
			socket.once("connect", () => {
				socket.destroy();
				resolve(true);
			});
			socket.once("error", () => resolve(false));
		});
		if (open) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`nothing listened on ${port}`);
}
