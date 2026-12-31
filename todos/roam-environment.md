# The environment contract and credentials, as a Roam plugin

## Opening prompt

> Read `AGENTS.md`, `docs/principles.md`, `README.md` ("The environment tools run with"
> and "Credentials"), then this spec. Ask Will what has got in his way since he began
> working in Roam: it may change the order of the plan. Then build it on a branch in a
> worktree, each step with tests that fail without it, on Roam's `testServer` with its
> test model: no Claude turns are needed. The design's core was tried on 2026-12-29
> (`roam.evidence.md`, "A bash of our own"); re-run it if Roam's version has moved.

Written 2026-12-29. Step 4 of `todos/roam.md`: by then Will works in Roam, with the
stand-ins that spec lists ("Between steps 3 and 4"). They come out when this lands. No plugin that does this was found among
the roughly 1,350 in a community directory that day (searched for direnv, devenv and
environment).

## What it's for

In Roam, an agent's `bash` on the server's own machine gets **every variable the server
has**, and nothing reads a project's direnv. A variable set in the server reached a
command (evidence, "The environment"). Roam's vault keeps stored values from agents
entirely, so it can't give one a GitHub token.

pier's contract stays what `README.md` says it is: the login shell's base, the
project's direnv, the settings, the identity, and granted credentials; an allowlist;
values redacted from output. This moves it, and doesn't redesign it.

## The design

**The plugin gives a `bash` of its own**, and Roam's is switched off.

- It takes `bash` from `createCodingTools()`, which `/v1/worker` exports, and wraps its
  `execute`: the call's `api.env` is replaced by one whose `exec` sets the contract's
  `env` with `inheritEnv: false`. Tried: a direct call and a script's `tools.bash()` both
  got the contract's variables and no others.
- pier's redaction (streamed output, the result, the spill file) wraps the same `api`.
- Roam's own `bash` is switched off and locked in `pi.json`
  (`kinds."pi.tools.coding".value.disabled: ["bash"]`, `lock: true`). With both on, the
  plugin's still won, but Roam logs an error, and nothing promises that order.

**Ruled out:**

- *pier's way now*, `createBashTool({ prepare })`: Roam's API doesn't export it, and a
  plugin's build refuses Durable's own tools module, since that imports Chord directly.
- *A `beforeTool` hook that rewrites the command:* it works for plain variables, but
  the rewritten command is stored in the transcript, and a token with it.

**What bypasses it**, each to be closed or written down:

- **The agents' terminals** (`pi.terminals.tools`): shells kept by pi-env, outside any
  tool of ours. An agent can also read and type into the windows a person opened in the
  session. Switched off (decided below): by hand at first, since `pi.json` can't
  (`roam.md`, step 1), then blocked by a `beforeTool` hook of this plugin's;
  `todos/roam-agent-terminals.md` is how they come back.
- **MCP servers run as programs, git for the Changes pane, `"!command"` keys:** the
  server's variables. The service's clean environment is the guard (`roam.md`, step 1).
- **Roam itself, as its owner.** An agent's `bash` runs as Will, and Roam trusts every process of
  his: it can ask the server's private socket for an owner link, or read the token `pier roam`
  keeps (`roam-tokens.json`, in pier's state directory), and then do in Roam all its owner may:
  other sessions, settings, plugins, this contract's own switches. Leaving variables out
  doesn't touch it, nor does ending pier's sign-in, since the socket gives another. pier's file
  adds a second way in, not more power. Only isolation closes it: a `bash` that can't reach
  the socket or the file. Until then it's to be written down, beside README's "Variables
  aren't a boundary", and shown by the checks (plan step 7). Read in Roam's source
  (`plugins/sign-in/owner.ts`, 1.12.0), not tried from a session.
- **Other machines:** the contract is this machine's. In a session on an SSH host the
  plugin must leave the environment alone, since this host's `PATH` means nothing there.

**Where each part runs.** Roam has a server and a process per session, where pier has
one daemon:

- *Server:* the login shell's variables, the SSH agent and its keys, the
  configuration: once per Pi, not once per session.
- *Session worker:* the tool, and direnv for the session's folder.
- A token's value crosses from server to worker for each call. To check: that it's never
  stored or logged on the way (Chord's outbox, telemetry).

**The folder is the key to all of it** (`docs/principles.md`, section 4). Raised by Will on
2026-12-30, when Claude had put the parent folder in place of one that was gone: *"Consider the
future case of environments and credentials. This could potentially leak badly."* So:

- A folder that's gone gets no environment and no credential, and every tool of ours is
  refused there. The Claude Code plugin already ends such a session's requests; this plugin
  checks for itself, since another provider wouldn't.
- **Grants go by path alone,** in pier too (`grants`, `credentials.ts`). A folder made later at
  the path of one that's gone, a new worktree or another project, inherits what was granted
  there, and what a session there may use. To design: whether a grant also names what the
  folder is (its repository, say).
- **Moving a session is a person's act,** `/cd <folder>`: it says what the session would gain and
  lose (the project's environment, the credentials by name) before it does it. Decided by
  Will, 2026-12-30: *"do A now and C later"*, A being the refusal and C this. pier's design of
  `/cd` is in `todos/environment.md`; Roam's part is `moveLocation`, and its page can already
  move a session without asking any of it.
- In a session on another machine the Claude Code plugin has Claude told the server's home
  folder (`roam-later.md`): a folder nobody chose. To be put right with the rest.

**The code.** `environment.ts` mixes what knows nothing of Durable (the login shell,
direnv and its cache, worktrees' `.envrc`) with what does (the tool, the hook, the prompt
sections). A Roam plugin may bundle the first and must take the second's pieces from
`/v1/worker`. So the file splits in two, and pier and the plugin share the first.

## Plan

1. Split `src/layer/environment.ts`, and `credentials.ts` where needed. pier's behaviour
   and tests unchanged.
2. The plugin: base variables, settings, identity, the `bash`, and the sections that
   say when a project's environment isn't ready.
3. direnv, with worktrees' `.envrc`.
4. Credentials: tokens, the SSH agent, redaction. Test that the value is in no store file.
5. The policy (`pi.json`) that switches off Roam's `bash`, the hook that blocks the agents'
   terminal tools, and a test that fails if either is back.
6. `/cd` in `pier roam`, as above.
7. `scripts/environment/`'s checks, run against Roam: the keep-out list and what a tool
   can still reach.

Carry over with it, as Roam settings the plugin gives (`HarnessSettings`):
`toolExecution: "sequential"` (a `bash` batched with an edit must run after it) and
pier's limit on a run's turns. Roam lets one plugin own each; check that none does.

## Decided

Will, 2026-12-29:

- **Where the plugins live:** *"This repo."* In `roam/<plugin>/`, sharing `src/layer/`.
- **The configuration's format:** *"JSON is fine then."* Roam's convention: a JSON file per
  plugin beside `pi.json`, which Roam checks and reports on, and Nix writes. pier's own
  stays YAML.
- **The agents' terminals are off** until they run under the contract: *"Okay, we can turn
  them off for now, but I'd like a spec to enable them in the future - in a way that
  inherits our environment/credential work."* So the function that works out a folder's
  variables is kept apart from the `bash` tool, for terminals to use later. People's own
  terminals in the page stay.

## Done when

In a Roam session in a project with a devenv, commands find its toolchain; `env` shows
the contract's variables alone; `git push` works with the agents' token where it's
granted and nowhere else; and the token's value is in no transcript or store. Then the
setup goes in `README.md`, and this file is deleted. `todos/environment.md` and
`todos/credentials.md` keep what's still open in pier's own version.
