#!/usr/bin/env node
// A stand-in for Claude Code: no login, no network. The file FAKE_CLAUDE names says how it
// behaves: `ok`, `out` (logged out), `fail` (it lists no models) or `silent` (it never
// answers when asked for them). Asked for an answer, it says where it runs and as which model.
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const mode = readFileSync(process.env.FAKE_CLAUDE, "utf8").trim();
const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const MODELS = [
	{ value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "Opus 5.6" },
	{
		value: "opus[1m]",
		resolvedModel: "claude-opus-5-6[1m]",
		displayName: "Opus (1M context)",
		description: "Opus 5.6",
	},
	{ value: "sonnet", resolvedModel: "claude-sonnet-5-6", displayName: "Sonnet", description: "Efficient" },
];

if (process.argv[2] === "auth") {
	const status =
		mode === "out" ? { loggedIn: false } : { loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" };
	process.stdout.end(JSON.stringify(status), () => process.exit(mode === "out" ? 1 : 0));
} else {
	// Which processes ran, for the test that none is left.
	writeFileSync(`${process.env.FAKE_CLAUDE}.${process.pid}`, "");
	const model = process.argv[process.argv.indexOf("--model") + 1];
	for await (const line of createInterface({ input: process.stdin })) {
		const frame = JSON.parse(line);
		if (frame.type === "control_request") {
			if (mode === "silent") setInterval(() => {}, 1000);
			else if (mode === "ok")
				say({
					type: "control_response",
					response: { subtype: "success", request_id: frame.request_id, response: { models: MODELS } },
				});
			continue;
		}
		if (frame.type === "assistant") continue;
		if (frame.shouldQuery === false) {
			say({ type: "result", subtype: "success", num_turns: 0 });
			continue;
		}
		await answer(frame, model);
	}
	// Its output ends well before it does: pi-claude-code misses an exit that comes first.
	if (mode !== "silent") process.stdout.end(() => setTimeout(() => process.exit(mode === "fail" ? 3 : 0), 200));
}

/** One answer, as Claude Code streams it: `SLOW` never ends, `PAID` was charged to usage credits. */
async function answer(frame, model) {
	const said = frame.message.content.map((block) => block.text ?? "").join("");
	const event = (value) => say({ type: "stream_event", event: value });
	const usage = { input_tokens: 1, output_tokens: 1 };
	const text = `cwd=${process.cwd()} model=${model}`;
	event({ type: "message_start", message: { id: "msg", role: "assistant", model, content: [], usage } });
	event({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
	if (said.includes("SLOW")) {
		event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "slowly" } });
		await new Promise((resolve) => setTimeout(resolve, 600_000));
	}
	say({
		type: "rate_limit_event",
		rate_limit_info: {
			status: "allowed",
			isUsingOverage: said.includes("PAID"),
			unifiedWindows: { five_hour: { utilization: 0.14, resetsAt: 1794888000, status: "allowed" } },
		},
	});
	event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
	event({ type: "content_block_stop", index: 0 });
	event({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } });
	event({ type: "message_stop" });
	say({
		type: "assistant",
		message: { role: "assistant", model, content: [{ type: "text", text }], stop_reason: "end_turn", usage },
	});
	say({ type: "result", subtype: "success", is_error: false, num_turns: 1, usage, user_message_uuids: [frame.uuid] });
}
