# Earendil's pieces, as last read

What pier relies on from Earendil, and where Earendil is going. `AGENTS.md` has the
constraints work must respect; this has the facts behind them, and the direction that
decides how long pier's parts last (`docs/vision.md`). It says what's true of the
versions pier runs; an update replaces what changed (`docs/updating.md`).

## Pi Durable, as pier uses it

Read from Durable 1.6.0's source and changelogs (a clone at `v1.6.0`), 2026-11-23, and
again at `v1.7.0`, 2026-11-29, `v1.8.0`, 2026-12-06, `v1.9.0`, 2026-12-10, and `v1.12.0`, 2026-12-29. 1.6.1
tagged Durable's unions with `kind` and split the transaction form of `submit()` into
`admit()`; 1.7.0's changes are internal. 1.8.0 stores indexed strings as plain text
(SQLite schema 3, below), adds a required `flushDir` to `FileSystem` (pier implements
none), refuses task kinds, document kinds and keys with a lone surrogate or NUL, and
adds a second image processor (`@earendil-works/pi-durable/images/pi-images`). 1.9.0
gives a retry backoff its start (`from`, beside `at`), stops re-sending the whole prompt
when sections or tools change order (below), and adds code mode's `api()` lookup.
1.10.0 adds pending namespaces (`pi.tool` 5); 1.11.0 has `abort()` answer the inputs it
withdrew, and code mode park while it waits on parked calls; 1.12.0 sizes a compaction
summary's output from the model's limit (it stopped at 13,107 tokens, thinking
included), and gives programs up to 1 MiB of `bash`'s output. pier reads none of those
results, and its redacting `bash` already turns `outputWindow` off, which 1.12.0 asks of a
wrapper that transforms output.

- **A library, not an app.** A harness: storage, tasks, conversations, extensions,
  compaction. The coding agent (`pi`) doesn't use it, and pi 1.2.0 removed the
  unreleased first-party server and client. Marked experimental: "The API changes
  without notice between releases."
- **Going back to an older Durable.** Three versions guard a store, each refusing
  what's newer than its code:
  - SQLite's schema (`durable_schema`, 2 from 1.5.2 to 1.7.0, 3 from 1.8.0): an older
    Durable won't open the store at all. 1.8.0 migrates a store to 3 when it first opens
    it, and pier at 1.7.0 then refuses it: "SQLite schema version 3 is newer than
    supported version 2" (tried 2026-12-06, on a copy). Going back from 1.8.0 needs the
    backup from before the update.
  - A document's version (`pi.live` 4 from 1.9.0, `pi.agent` 1, …; pier's own are 1):
    reading a newer one throws. 1.9.0 migrates `pi.live` 3 when it reads it, and stores
    4 when it next writes it, so the store goes forward without a step of its own, but
    not back: pier at 1.8.0 then fails on it, "Document 35601 (pi.live) has newer
    version 4 than 3" (tried 2026-12-10, on a copy). The changelog lists it under
    "Changed", not "Breaking Changes". Since 1.9.0, pier's daemon copies the store before
    either upgrade, and refuses a store with a newer schema or document version.
  - A task's version (`pi.tool` 5 from 1.10.0, 4 from 1.6.0; `pi.generation` 3 from
    1.6.0, 2 in 1.5.2): an older Harness leaves a newer task `blocked`, `task_too_old`.
    pier at 1.9.0 lists every conversation of a store 1.12.0 has written (tried
    2026-12-29, on a copy); a tool call 1.12.0 left mid-run would block there.

  Going from 1.6.0 back to 1.5.2 meets only the last (tried 2026-11-24, on a copy).
  pier at 1.5.2 opened a store 1.6.0 had written, listed every conversation, and ran
  new messages. A conversation 1.6.0 left mid-run showed busy, with nothing reported,
  until Esc ended its run (`orphaned`, `task_too_old`); then it ran again. A daemon
  stopped while idle leaves no such run. Minor releases have moved the others before
  (1.4.0 changed SQLite's schema).
- **Blocked tasks** (spec section 5.4, read 2026-11-24). When a task is about to run,
  Durable looks up its code by kind in the registry. Exactly three outcomes block it:
  no definition (`missing_task`), a stored version newer than the code
  (`task_too_old`), or an older one whose `migrate` throws (`migration_failed`). So a
  task blocks whenever the code and the record disagree, which happens when:
  - an extension defining a task kind is uninstalled, installed only after the
    Harness opened, or moved between extensions (a gap between the two installs);
  - a store is opened by an older Durable (the rollback, above);
  - a newer Durable's migration fails on an older record.

  An after-run task whose extension is gone blocks its run too. In pier today, whose
  extensions define no tasks, only the last two can happen.
- **What Durable means by it: never lose work over code.** "The Harness never
  terminalizes a task merely because registry code is missing or incompatible,
  neither at open nor later." A blocked task:
  - keeps its record unchanged, and stays `pending`, `waiting` or `sleeping`;
  - stays live, and an ordinary one still holds its conversation busy;
  - is reconsidered whenever the registry changes, so installing code that fits
    resumes it where it stopped. Blocked is derived, never stored;
  - isn't active in `wake()`: only a registry change can let it run, so nothing need
    poll it.

  Ending one is the way out that loses something. Its abort handler can't run (that
  code is what's missing), so an abort settles it `orphaned`, not `aborted`: "no task
  code ran, so external effects the task started may remain uncleaned". Only an abort
  orphans a task. `Conversation.abort()` reaches an ordinary blocked task (a run ends
  `runFailure` `orphaned`, with the reason as `detail`); a background one needs
  `abort({ background: true })` (checked 2026-11-24).
- **How it's seen.** The task graph (`harness.watchTaskGraph()`) gives each live
  task's `blocked` reason and `background` flag, and follows the registry without a
  commit. `onReport` says nothing of a task blocked at reservation: it reports only a
  failed migration (`migration_failed`, once) and a running task whose definition
  goes (`task_outdated`). pier's daemon watches the graph and tells clients (README,
  "Blocked").
- **Watching is state, not events.** `Conversation.watch(context, window?)` gives
  `{ kind: "value", value, ops }`; `watchEvents()` and `viewState()` are gone. The
  view's `entries` are a window (the newest 50, at most 100), and
  `ConversationTranscript` keeps a client's transcript over it, pages older entries,
  and resumes after a dropped connection with only what was missed. Its loader must
  pass on the page's `next` cursor: a page without one means the start is reached, or a
  gap filled, so dropping it stops paging after one page. Deliveries fold
  the commits made while the listener runs; past 10,000 pending operations, one
  whole-value replacement.
- **Shown before stored.** Streamed text, tool output and a tool's `running` status
  reach watches at once, and storage within `settings.progress.persistWithinMs` (1 s).
  `observeCommits()` sees only stored commits.
- **Crash recovery.**
  - A model request cut off by a crash is a failed attempt under `settings.retry`,
    with the partial answer kept and marked aborted; with no retry left, the run ends
    with `pi.live.runFailure` reason `interrupted`.
  - A cut-off tool call reruns only if declared `replay: "safe"`; otherwise the model
    gets an `interrupted` result (seen for bash, in the gate). A call whose intent
    wasn't stored yet hadn't started, and runs normally.
  - A task cut off `settings.restartLimit` (5) times in a row ends.
  - `submit({ type: "continue" })` carries on after a failure.
- **Storage.** One process owns a storage, with no locking between processes. A
  storage error closes the whole Harness; `harness.closed` tells the host. Group
  commit made one Harness for 128 conversations about 30% faster on local SQLite, and
  the scheduler no longer slows with the number of conversations (2048: 88 to 459
  runs/s), which favours one Harness for every conversation, as pier has.
- **Ids** are branded numbers from one counter shared by every record; id 1 is the
  root conversation.
- **The provider session id**: each conversation has a persisted UUIDv7 (`pi.provider`)
  that Durable sends to pi-ai as `sessionId`. It survives reopening, retries,
  compaction and model changes; a fork or child gets a fresh one. pier keys Claude
  Code's directory, and its cleanup, by it.
- **Provider resources** (#11961): `harness.close()` joins its tasks, then calls
  `cleanupSessionResources(id)` for every provider session id its tasks used, and only
  those, so another Harness in the process keeps its own. Nothing releases one when a
  conversation idles; pier's daemon does, after five minutes. pi-ai also exports the
  registry as `@earendil-works/pi-ai/session-resources`. pi-claude-code, loaded
  through jiti, registers its cleanup on the same pi-ai module instance Durable calls.
- **Compaction** sends `cacheRetention: "none"` with the conversation's `sessionId`,
  runs in the background while the conversation goes on, and places its summary at the
  next turn boundary.
- **The prompt** is built from extensions' sections and stored as positional `system`
  messages; only what changed is sent again, in one `pi.system` entry. A section keeps
  its place when its value changes; a new one, or one that comes back after a request
  without it (pier's `project_context` and `skills` when a directory has none), is
  appended. Before 1.9.0, a section that came back out of order re-sent the whole
  prompt. The extensions' order returns at the next compaction's baseline. `beforeRequest` on `GenerationTask` sees
  a request's messages just before the model call.
- **Tools' environment.** The Harness's `env` callback builds one per tool call from
  the conversation (its id, `cwd`, committed reads):
  `new NodeExecutionEnv({ cwd, shellPath?, shellEnv? })`, with `shellEnv` laid over
  `process.env`. Example `29-sandbox-per-conversation.ts` gives each conversation a
  sandbox of its own. `settings.toolExecution` is `"sequential"` or `"parallel"`.
  Durable's bash has no default timeout.
- **Suspendable work**, which `docs/vision.md` counts on for long-running work:
  - Signals: `defineSignal()` defines a typed value that `harness.signal(taskId, …)`
    delivers to a task from outside; a sleep can wait for signals, a time, or both.
  - A tool's `execute()` can return a park (`{ sleep }` or `{ wait }`) instead of a
    result, and runs again once woken. A parked call holds no invocation, and its slot
    shows `sleeping` or `waiting`. Examples 38–46 cover a webhook, polling, a
    subagent, an approval gate.
  - `beforeTool` hooks can park a call (gates); `afterTools` and `onYield` hooks can
    start tasks (`HookTask`); pier uses none of them.
  - `SubmissionDraft.notify` signals a task when a submission settles, and
    `onAbort: "keep"` keeps a queued input through an abort.
  - pier's client doesn't draw a parked slot yet: pier has no tool that parks.
- **`durationMs` of a tool result** runs from the tool task's first run to its
  result, hooks, parks, crash downtime and reruns included. pier passes it on to pi's
  tool component (`tool-calls.ts`).
- **`@earendil-works/pi-durable/images/fit`** fits images to a model's limits
  before they're stored, as pi does. pier doesn't take images in yet.

## pi's own pieces

- **pi-tui** is a general terminal UI toolkit (editor, Markdown, select lists,
  overlays, images) with no agent dependencies.
- **The coding agent exports its interactive components** "for extensions"
  (`packages/coding-agent/src/index.ts`), and `ModelRuntime`, `SettingsManager`,
  `KeybindingsManager`, `loadProjectContextFiles`, `loadSkillsFromDir` and
  `formatSkillsForPrompt`; pier's skills section uses the last two. pier's client uses
  the components and pi's tool definitions' renderers. Not exported: the theme
  instance and theme controller (pier imports them from `dist/` by path), the working
  indicator, the app keymap, `createAllToolRenderers`, `formatTokens`,
  `getModelSearchText` and `getModelSearchPenalty` (a model's `label` matched, its
  `rank` demoting it among similar matches, since 1.9.0), `createInteractiveTui` and
  `createChatViewport` (pier rebuilds what it needs).
- **pi-tui's `render()`** returns `readonly string[]`, and a `Container` returns the
  same cached array while its children are unchanged, so output must be copied before
  it's changed. Enter on a menu submits only from the command-name menu; pier's
  `asPicker` sends an argument's command itself. pi's `CustomEditor` runs Alt+Enter
  (`app.message.followUp`) as an action, taking a menu's pick first as Enter does
  (`confirmAutocomplete`); pier binds that action rather than catching the key ahead of
  the editor.
- **pi-claude-code** is pinned to `53f46bb` (2026-12-22), its newest commit on
  2026-12-29. Since `d5b5e04`: replayed turns tagged with the model that answered, so
  Claude Code keeps their thinking; repeated date reminders dropped and the final cache
  breakpoint kept off trailing system messages, for a stable prompt-cache prefix;
  interrupted turns and orphaned tool calls dropped before replay; a 200 stream's
  server error retryable; aliases for tool names Claude Code can't take. None of it
  to its model list, which stops at Opus 5.5: pier asks Claude Code for the rest
  (README, "Claude, through Claude Code"). Its model discovery listens for Claude
  Code's exit only after the output ends, so it can wait for good; pier gives it a
  deadline.
- **pi-ai's Anthropic list** gives Claude Code's models their figures: Opus 5.6 and
  Sonnet 5.6 from 1.11.0. `defaultModelPerProvider` stays on `claude-opus-5-5`, where
  pier's default is 5.6.
- **Isolation, for later:** `@earendil-works/pi-env` runs tools on another machine
  through a small Rust daemon over SSH, while the harness and credentials stay local;
  Gondolin runs QEMU or krun micro-VMs. For that work to take up: pier trusts every
  project, loading its AGENTS.md and skills without asking, where classic pi gates them
  on project trust and agentskills.io suggests the same.

## Earendil's direction

- **Pi Roam** (`apps/roam`, `@earendil-works/pi-roam`), Earendil's app, first released on
  2026-12-21 as an alpha. Read at 1.12.0 and at `6549fef83`, 2026-12-29, through its
  docs and the plugins pier's own work leans on. It was p4 until its release, and p3
  before that; both are in pi's git history. pier is moving onto it (`todos/roam.md`).
  - **What it is:** "One Pi per person": a server on the person's machine, a worker
    process and a store per session, a web page, and the command `pi-roam`. MIT, on
    npm, under the packages' version. Node 26.15.1 or newer. macOS and Windows apps
    wrap the page; on Linux it's the browser. Several Pis can run on one machine
    (`--pi <name>`), and each keeps its own sessions: there's no list across Pis
    without Radius, and syncing sessions between them was rejected.
  - **What it's for:** "a small operating system for agents": apps that people and agents
    use together, coding being the one built in. Mario, at the release: it's "(currently)
    not aiming for the terminal". Armin, asked for a TUI: "There will be!", undated.
  - **Everything is a thing.** A kind declares state, methods and ticks as one Chord
    contract; workspaces (a Pi, a project, a session) hold things and people; a tick
    decides what a party may do. A plugin gives the agent tools, sections and hooks,
    which are Durable's own (`thingHarness`, `HarnessPlugins`), and imports Roam only
    through `/v1`. Its build refuses Chord and Durable's tools imported directly.
  - **Code mode is the default:** read, write, edit and bash are direct, and nearly every
    other tool is behind it.
  - **What pier has and Roam has too:** AGENTS.md files, skills (`.agents/skills` among
    them), SSH hosts, subagents, read marks, crash recovery, a login-shell probe (for
    model keys only), and upgrades by versioned migrations.
  - **What it lacks for Will:**
    - *the environment contract:* `bash` on its own machine gets the server's whole
      environment, and nothing reads direnv;
    - *credentials for agents:* its vault never gives one a value;
    - *Claude Code:* only through others' plugins. A `ModelProvider` kind takes a pi-ai
      `Provider` as it is, and pi-claude-code runs behind one unchanged. Claude is then
      told the server's directory, not the session's;
    - *a terminal client;*
    - *forks and the session tree:* planned as ERNDL-1632. Built today are a subagent
      that starts with a copy of the conversation, and a handoff to a fresh context;
    - *a run that goes on by itself after its worker alone crashes:* it went on when
      somebody opened the session (one trial). After a server restart it does by itself.
  - **Its conversations are Durable's:** `AgentConversation`'s view is Durable's
    `ConversationView`, and its entries can be appended through Durable's API, so pier's
    client can draw them and pier's conversations can move there.
  - **No sandbox:** agents have the machine user's rights, as in pier. Mario's plugin runs
    sessions in Gondolin micro-VMs.
  - **Reaching it:** it listens on loopback. By another name it answers only as HTTPS,
    from behind a proxy; Radius is the built-in way in from elsewhere.
  - **Its configuration** is JSON files it never writes to, with a system-wide policy in
    `/etc/pi`, both meant for Nix among others.
- **Its plugins** are many and days old: a community directory listed about 1,350 on
  2026-12-29. Mario's own cover schedules, approvals of commands, Gondolin and voice. A
  plugin runs with the user's rights, so each is read before it's installed.
- **Radius**, Earendil's hosted service: a paid model gateway, web search, shared
  artifacts and an MCP server, closed source (radius.earendil.com/docs). For Roam it's an
  optional relay for remote access ("Roaming", free during the alpha), with backups,
  storage and compute planned. pier's equivalents are the tailnet and backing up a SQLite
  file.
- **Staying aligned with Roam** (the rules are in `docs/principles.md`, sections 2 and 6;
  in what follows, read before the release, Roam is still called p4):
  - **Read it at every pi update** (`docs/updating.md`, "Pi Roam"), and check the events
    in `docs/vision.md` there.
  - **Keep the layer in its shape** as Will's tools are added: each a Durable
    `defineTool`, with a `replay` setting, nothing reaching `src/host/`. Code mode is
    decided with the first tool ("Code mode, for that decision", below).
  - **p4's backup isn't pier's** (read at `bac24f052`). p4's `backup`
    plugin (about 3,500 lines) is continuous off-site replication: each store's
    outbox (Chord's record of every commit) streams to a target the owner chooses (a
    folder, an account), within 5 seconds of a commit, with a catch-up that wakes idle
    sessions, and `restorePi` rebuilds a whole Pi from it into an empty data directory,
    on a new device. It answers a lost disk or a new machine, which isn't pier's
    concern. Nothing in p4 copies a store before an upgrade, and
    its docs don't take up going back to older code: p4 migrates a store in place,
    one version at a time, and refuses one newer than its code (`docs/data.md`).
    It keeps every version's definition and never edits a shipped step, so a store
    or backup of any older version replays them all; pier's documents follow the
    same rule (`docs/principles.md`, section 2). Two of its rules pier's upgrade
    copy shares: the store is never restored by the
    process that has it open (p4's server never restores itself; `pier restore`
    refuses while a daemon answers), and a restored store is a whole file put in
    place before anything opens it.
  - **Configuration and the login shell, as p4 does them** (read at `08a54686f`). pier
    keeps to p4's shape where it has the same need, and differs only by choice:
    - **Configuration files:** p4's `pi.json`, like pi's `settings.json`, is read by
      code of its own, checked against schemas built with `chord` and `pi-schema`, its
      keys camelCase, its JSON Schema published (`apps/p4/scripts/generate-schemas.ts`,
      `apps/p4/schemas/`), with no configuration library. pier's `config.yaml` is the
      same (`src/host/config.ts`, `scripts/generate-schemas.ts`), but for one
      exception: YAML to write, read as JSON only (YAML's JSON schema).
      Variables say where p4's files are, never what's in them; so pier's
      `PIER_CONFIG`, `PIER_SOCKET` and `PIER_STATE_DIR`.
    - **`pi.shell-env`** (`apps/p4/plugins/shell-env`) reads the login shell's
      variables for p4's server code (model providers' `"$NAME"` keys), and follows
      changes to the startup files. It's a plugin of an app, so pier's daemon can't
      use it: `probeLoginEnvironment` (`src/layer/environment.ts`) copies its way of
      starting the shell (the variables a terminal starts one with, `-l -i -c` then
      `-l -c`, the result to a file in a private folder). pier reads once, at the
      daemon's start, rather than following changes. It follows named variables only, so
      whether it can replace the probe in a Roam plugin is still to see.
    - **`pi.secrets`** keeps every stored value from agents. pier's agents' token
      reaches a tool's environment; `todos/credentials.md` has the comparison.
  - **Memory:** Roam's budget is 55 MiB a session worker, and one measured 60 with a
    provider loaded, beside a server of 156. pier's daemon, with every conversation in
    one process, was at 283 MiB in daily use.

## Code mode, for that decision

Read at Durable 1.9.0 and p4 `cc2a1db91`, 2026-12-10, for the call `docs/principles.md`
leaves to the first of Will's tools. Nothing of it is built in pier.

- **What it is.** `createCodemodeExtension({ sandbox })`
  (`@earendil-works/pi-durable/codemode`) adds one tool, `codemode`: the model writes
  JavaScript that calls the conversation's tools as `await tools.<name>(args)`, in a
  QuickJS VM (`@earendil-works/pi-codemode`, already in pier's `node_modules` as
  Durable's dependency). Each call is a nested tool call, and only the script's output
  reaches the model. Scripts have no timers, `fetch`, `process` or modules: their one
  capability is calling tools. `store(key, value)` and `load(key)` keep JSON per
  conversation.
- **How the model finds tools (1.9.0).** A `codemode` prompt section lists each
  namespace in one line and names the tools the model isn't offered directly.
  `inlineBudget` now defaults to 0, so no declarations sit in the prompt: a script
  calls `api(namespace)` for its signatures, `api("github.get_me")` for one tool, or
  `api({ query })` to search, before first use. A tool's name may be written in any
  case or punctuation (`tools.Bash`). The `codemode` tool's description is about a
  third as long as before. `searchTools()` and `describeTool()` still answer, for
  scripts written against them. The coding agent's codemode shares the same section
  and description (pi-codemode's).
- **It survives a restart.** The sandbox is deterministic (a virtual clock, seeded
  randomness), and each result a script gets is journaled before it's delivered, so a
  rerun after a crash replays the journal, reattaches to its nested calls by key and
  goes on, rather than calling tools twice. It ends in an error instead if the script
  takes another path, or the sandbox's fingerprint (its heap cap among it) or code
  mode's version changed. This is the property pier wants of any tool
  (`docs/principles.md`, "Every tool says whether it may rerun"), and Durable gives it
  to scripts whole.
- **What a tool behind it needs.** A `structuredOutputSchema` and `structuredOutput`,
  so scripts get values, not text (`tools.bash()` resolves to `{ output, exitCode, … }`,
  also for a nonzero exit). A description whose first sentence stands alone (indexes and
  search results show only that), the contract (formats, ids, units, paging) in the
  field descriptions, and errors worded as the fix. A namespace per extension
  (`namespace: { name, description, instructions? }`), as one per MCP server.
- **How p4 uses it** (`apps/p4/docs/harness.md`, "Code mode";
  `plugins/harness/codemode.ts`). Installed first, with `models: false` and no
  `tool_search`. Every tool is behind it unless `direct: true`; read, write, edit, bash
  and subagent are direct. A worker thread per script, its VM capped at 64 MiB (fixed:
  the cap is part of the fingerprint), no CPU limit beyond the script's `timeout_ms`.
  The sandbox starts at the first script, so a session that runs none loads no wasm.
  Tools are named `<noun>__<verb>` (decision 226), reached as `tools.<noun>.<verb>()`.
- **Claude, through Claude Code.** pi-claude-code shows pi's tools to Claude Code as
  an inert MCP inventory, and hands each call back to pi (its `ARCHITECTURE.md`). So
  `codemode` reaches Claude as one more MCP tool, and the scripts' nested calls never
  pass through Claude Code at all: they run in Durable. Nothing Earendil has published
  says how well Claude writes these scripts through Claude Code; neither pi-claude-code
  nor p4's docs mention the other. The gate would show it, with one of Will's tools
  behind code mode and a turn that has to find it with `api()`.
- **What it would cost pier.** One extension in the layer, installed before the
  others, and a sandbox (`new CodemodeSandbox({ memoryLimitBytes })`, p4's numbers to
  start from). pier's client draws a `codemode` call as a tool it doesn't know (its
  arguments, then its output) until it gets a renderer; the call's `details` list the
  nested calls, which a renderer could show. The prompt grows by the section, a line a
  namespace; with only direct tools, by nothing beyond the tool.

## Prior art

- **Where a package's skills go** (read 2026-11-17): nixpkgs settled it in
  [#547426](https://github.com/NixOS/nixpkgs/issues/547426) as
  `$out/share/skills/<pname>/<skill>/`, in the order the rest of `share/` uses (icons,
  man pages, `gsettings-schemas/<name>`). The `installAgentSkills` setup hook
  ([#558216](https://github.com/NixOS/nixpkgs/pull/558216), September 2026,
  `doc/hooks/installAgentSkills.section.md`) installs them there, and a dozen packages
  use it (herdr, hunk, worktrunk, ctx7, just, gh-stack…); ketch, gogcli and
  todoist-cli don't yet. Agents don't scan packages: the user points them at the
  directories, as home-manager's claude-code and opencode modules take `skills` paths.
  [agentskills.io](https://agentskills.io/client-implementation/adding-skills-support)
  covers the agent's side: project and user scopes, `.agents/skills` for skills shared
  between agents, user-configured paths, the project's skill winning a name, and,
  optionally, a trust check on a project's skills.

- [disler/durable-pi](https://github.com/disler/durable-pi): a per-device backend
  (HTTP and server-sent events, a bearer token, a SQLite file per session plus a
  catalog), a web hub, and a pi-style TUI. Its API and SDK (`apps/dpi-sdk`) are worth
  reading for protocol ideas.
- pi 1.0.0's Durable demo (`packages/coding-agent/src/experimental/durable/` at
  `v1.0.0`, removed in 1.2.0): a coding agent on Durable with pi's TUI. Kill it
  mid-tool, restart, and the turn finishes: "Nothing in the TUI handles recovery; it
  only renders the conversation view."
