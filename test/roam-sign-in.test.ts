// Finding Roam and signing in to it, against a stand-in for its private socket and its
// sign-in route: what's asked, what's kept, and that nothing is started or overwritten.
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { type AddressInfo, createServer as createSocket, type Server as SocketServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ownerToken, RoamRefused, roamAddress, roamDir } from "../src/layer/roam/sign-in.ts";

let dir: string;
let tokens: string;
let http: Server;
let socket: SocketServer;
/** What the socket answers a request of each kind, and the requests it got. */
let answers: Record<string, unknown>;
let asked: unknown[];
/** The one-time tokens the route still takes, and how many it gave a lasting one for. */
let links: Set<string>;
let given: number;

const port = () => (http.address() as AddressInfo).port;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "pier-sign-in-"));
	tokens = join(dir, "state", "roam-tokens.json");
	asked = [];
	links = new Set();
	given = 0;
	http = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			const { token } = JSON.parse(body) as { token: string };
			if (request.url !== "/_pi-roam/sign-in/owner/" || !links.delete(token)) response.writeHead(403).end();
			else response.end(JSON.stringify({ token: `lasting-${++given}` }));
		});
	});
	await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
	answers = {
		status: { kind: "running", port: port(), host: "0.0.0.0", version: "1.12.0" },
		command: () => {
			const once = `once-${links.size}-${given}`;
			links.add(once);
			return { kind: "answer", value: `http://127.0.0.1:${port()}/_pi-roam/sign-in/owner/#${once}` };
		},
	};
	socket = createSocket((connection) => {
		connection.once("data", (data) => {
			const request = JSON.parse(data.toString()) as { kind: string };
			asked.push(request);
			const answer = answers[request.kind];
			// In two pieces, as a socket may give any answer.
			const text = `${JSON.stringify(typeof answer === "function" ? answer() : answer)}\n`;
			connection.write(text.slice(0, 5));
			setTimeout(() => connection.write(text.slice(5)), 5);
		});
	});
	await new Promise<void>((resolve) => socket.listen(join(dir, "server.sock"), resolve));
});
afterEach(async () => {
	http.close();
	socket.close();
	await rm(dir, { recursive: true, force: true });
});

describe("Roam's data directory", () => {
	it("is the default Pi's, unless a variable names another", () => {
		expect(roamDir({ XDG_DATA_HOME: "/data" })).toBe("/data/pi/pis/default");
		expect(roamDir({ XDG_DATA_HOME: "/data", PIER_ROAM_DIR: "/else" })).toBe("/else");
	});
});

describe("its address", () => {
	it("is loopback at the port it says, whatever it listens on", async () => {
		expect(await roamAddress(dir)).toEqual({ host: `127.0.0.1:${port()}`, version: "1.12.0" });
	});

	it("is worth asking again for while Roam starts, or isn't there", async () => {
		answers.status = { kind: "starting", pid: 1 };
		const starting = await roamAddress(dir).catch((error: unknown) => error);
		expect(String(starting)).toMatch(/still starting/u);
		expect(starting).not.toBeInstanceOf(RoamRefused);
		const none = await roamAddress(join(dir, "none")).catch((error: unknown) => error);
		expect(String(none)).toMatch(/No Pi Roam runs on/u);
		expect(none).not.toBeInstanceOf(RoamRefused);
	});
});

describe("the owner's token", () => {
	it("is got by a one-time link, and kept where only its user can read it", async () => {
		expect(await ownerToken(dir, tokens)).toBe("lasting-1");
		expect(asked).toEqual([{ kind: "command", name: "owner-link" }]);
		expect((await stat(tokens)).mode & 0o777).toBe(0o600);
		expect((await stat(join(dir, "state"))).mode & 0o777).toBe(0o700);
		expect(await readdir(join(dir, "state"))).toEqual(["roam-tokens.json"]);
	});

	it("is used again, and replaced only when it's refused", async () => {
		await ownerToken(dir, tokens);
		expect(await ownerToken(dir, tokens)).toBe("lasting-1");
		expect(await ownerToken(dir, tokens, { renew: true })).toBe("lasting-2");
		expect(await ownerToken(dir, tokens)).toBe("lasting-2");
	});

	it("keeps another Roam's beside it, and outlives a file that isn't one", async () => {
		await mkdir(join(dir, "state"));
		await writeFile(tokens, JSON.stringify({ "/other": "theirs" }));
		await chmod(tokens, 0o644);
		await ownerToken(dir, tokens);
		expect(JSON.parse(await readFile(tokens, "utf8"))).toEqual({ "/other": "theirs", [dir]: "lasting-1" });
		expect((await stat(tokens)).mode & 0o777).toBe(0o600);
		await writeFile(tokens, "{ half");
		expect(await ownerToken(dir, tokens)).toBe("lasting-2");
	});

	it("isn't there for a Roam that gives no link", async () => {
		answers.command = { kind: "unknown", name: "owner-link" };
		await expect(ownerToken(dir, tokens)).rejects.toThrow(RoamRefused);
	});
});
