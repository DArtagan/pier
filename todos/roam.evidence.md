# Evidence for the move to Roam

What `roam.md`, `roam-environment.md`, `roam-agent-terminals.md`, `roam-terminal.md`,
`roam-conversations.md` and `tailnet-https.md` rest on. Not a spec: deleted with the last of them.

All of it was run on 2026-12-29 on thenixbeast, with `@earendil-works/pi-roam` 1.12.0 from
npm, Node 26.15.1 from nixpkgs, pi-claude-code at `53f46bb` and Claude Code 2.1.358, with
Claude Haiku 4.5. Source read at `6549fef83`. Apart from "Running it", it was through
Roam's own `testServer`: the real server with real worker processes, in a test's process,
signed in by the test. Nobody has opened the page yet. The scripts are in Will's main
checkout, `captures/roam/` (`spike/`, `run/app/spike/`).

## Running it

- `npm install --ignore-scripts`: 200 packages, 72 MB. `pi-roam --dir <folder> start`
  answered in 1.0 s, on 127.0.0.1 alone.
- Memory not shared with other processes: an empty server 156 MiB, its supervisor 13, a
  session's worker 60, its `claude` 41. pier's daemon, in use, was at 283 MiB. Not like
  for like.

## Claude

- pi-claude-code's `provider.ts`, bundled and unchanged, behind a provider plugin of 62
  lines (a kind, one model, no login status). Two tool calls and an answer; the
  AGENTS.md in the project was followed.
- The cache: a second turn read 5,746 tokens and wrote 429.
- Asked for its working directory, Claude named two: the project's, from Roam's prompt,
  and the server process's, from Claude Code's environment block.
- Griesser's plugin (`HazAT/ultimate`, `plugins/claude-code`) says it had to copy
  pi-claude-code, since a plugin's build refuses `import.meta` and a second pi-ai. The
  trial got round that by loading the bundle at run time with `createRequire`.

## The environment

A variable set in the server's process, read by the agent's `bash`:

| | `$SPIKE_LEAK` | variables |
|---|---|---|
| Roam's `bash` | `leaked-from-the-server` | 100, with that one unset by a hook |
| a `bash` of our own | empty | 7 |

No file in Roam, pi-env or Durable mentions direnv or devenv.

## A bash of our own

`spike/env-plugin`, `env.test.ts`, with Roam's test model:

- Importing `@earendil-works/pi-durable/tools` fails the plugin's build: "plugins import
  Chord through the app's API … never directly".
- Wrapping `createCodingTools()`'s `bash`, with `env.exec` replaced: a direct call and a
  code mode script both ran with the plugin's variables only.
- With Roam's `bash` on as well, the plugin's ran, and Roam logged `pi.tools.coding: Error:
  installed without tools other extensions own: bash`. Switched off by policy, no error.

## A terminal's environment

`spike/pty.mjs`, `openTerminal` of `@earendil-works/pi-env` 1.12.0 with its own daemon, no Roam.
`SHELL` is bash, and a variable is set in the process that starts the daemon:

| Opened | `$SPIKE_LEAK` | variables |
|---|---|---|
| as Roam's terminals plugin does (adds `TERM` and two more) | `leaked` | 120 |
| five variables, `inheritEnv: false`, the login shell | empty | 49 |
| the same, `bash --noprofile --norc` | empty | 8 |

Read, not run: Roam's `terminals/host.ts` passes a fixed `env` and no way to add to it.
`MachineHost.terminals` is what a machine kind provides, and `badlogic/pi-roam-gondolin`
provides one (`connector.ts`, `worker.ts`).

## Crashes

- **`kill -9` of the worker during a `bash`:** the command went on without it and wrote its
  file; once the session was opened, the call was `interrupted`, wasn't rerun, and the
  turn finished.
- **Unattended:** a run of two calls, broken during the first. After the worker's kill,
  the second hadn't run 30 s later, and ran once a client opened the session. After a
  server restart, it ran with nobody attached. One trial each.

## The terminal client

`bridge.ts`, 136 lines, and pier 0.10.0 from the Nix store, in tmux at `--tui-mode regular`:
a turn with `bash` and `edit`, Esc during `sleep 30`, leaving during a run and
`pier resume 1` after it, two panes on one session. The bridge had no `/fork`, `/name`,
`/done` or states; the test server made the sessions and signed in.

## The conversations

`import.test.ts`, on a `VACUUM INTO` copy, since deleted:

- 92 conversations: 88 imported, 4 with no entries. 37,211 entries, 352 MB as JSON
  (forks repeat their shared history), 27 and 28 s in two runs. No failures, and no
  errors reported by the server.
- The store holds five kinds of entry (`pi.user`, `pi.assistant`, `pi.tool-result`,
  `pi.system`, `pi.compaction`), 4 compactions, and no context edits.
- The longest, 2,667 entries, opened with a window of 50.
- Four conversations of 6 to 14 entries were each asked for the first words of their
  first message, on Haiku, and each answer was right. (One was counted wrong by the
  script, for quoting with an introduction.)

## The tailnet

`wscheck.mjs`, a WebSocket to `/chord` with the server started with
`--public-host thenixbeast.forge.local:18799`. 401 is "let in, now sign in"; 403 is refused:

| Host | Origin | |
|---|---|---|
| `127.0.0.1:18799` | `http://` the same | 401 |
| `thenixbeast.forge.local:18799` | `http://` the same | 403 |
| `thenixbeast.forge.local:18799` | `https://` the same | 401 |
| `evil.example` | `https://` the same | 403 |
