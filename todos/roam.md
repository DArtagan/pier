# Moving to Pi Roam: the order, and what it takes

## Opening prompt

> Read `AGENTS.md`, `docs/vision.md` and `docs/principles.md`, then this spec. It holds
> the order of the move and the step that has no spec of its own (step 1, the service).
> Take the step Will names, else the first not done, and open its spec. Put that step's
> open questions to Will before building. Record his answers verbatim and dated. Open
> `roam.evidence.md` only to re-examine a conclusion; re-run its check first if Roam's
> version has moved.

**Where it stands (2026-12-30).** Step 1 is half done, and step 2 is built:

- **Done:** the Claude Code plugin (#42), in the release PR for 0.11.0 (#43). `main` built as
  dotfiles' package that day, the plugin in it at
  `lib/node_modules/pier/roam/claude-code`.
- **Next in step 1, in dotfiles, once 0.11.0 is released:** pier's version bumped; Roam's
  package and user service, for both hosts; its `pi.json`; GitHub through the token's file;
  then Will switches the agents' terminal tools off on each host. Its questions are
  answered. `direnv exec` from a Roam session is still to be tried.
- **Step 2** is built, as `pier roam`, and waits for step 1's service for Will to work in it:
  `roam-terminal.md`.

Written 2026-12-29. Pi Roam, which was p4, had its first public release on 2026-12-21,
as an alpha (`@earendil-works/pi-roam` on npm). What it is: `docs/upstream.md`, "Pi Roam".

## Decided

- **The order** (Will, 2026-12-30): *"it's actually more important to me to move to have
  the pier/roam terminal client and port my conversations - than it is to have the
  environment and credentials plugins. Because that would let me immediately start using
  roam as my daily driver - and then building on and improving it as I use it."* So what
  gets him working in Roam comes first, and what isn't needed for that waits. Claude's
  first order had the environment plugin at the head.

- **The Claude provider** (Will, 2026-12-30): *"A small plugin around pi-claude-code: sounds
  good. Ideally one that carries through all the functionality we have today."*
- **GitHub, until step 4** (Will, 2026-12-30): *"Sure, let's use the existing token file."* A
  git credential helper reads it, below.
- **Both hosts, kept in sync** (Will, 2026-12-30): *"Whichever route constrains the amount
  of custom work we need to do. If it turns out to be more simple to keep all hosts in
  sync, that's fine with me."* It is: dotfiles' `pier.nix` is one module both hosts
  import, and Roam's sits beside it.

- **Small plugins** (Will, 2026-12-30): *"I'd rather have smaller, more modular plugins, than
  monoliths."* And what `pier roam` can do by itself needs no plugin. So each plugin does one
  thing. `roam-environment.md` has the environment and the credentials in one: whether they
  part is to be settled with him before it's built.

Will, 2026-12-29:

- **The direction**, as Claude proposed it, with `/fork` and `/tree` left out: *"Yes
  please."* pier becomes Will's Roam plugins, his Nix module and a thin terminal client.
  Its daemon retires.
- **Forks:** *"We can leave /fork and /tree out for now. I use it occassionally, but can
  probably wait for upstream's implementation."* Upstream's is planned as ERNDL-1632
  ("Forks and the session tree"), with no date; it's checked at each pi update.
- **His conversations come along:** *"I would like to port my conversations from pier to
  pi-roam, if possible."* It's possible (`todos/roam-conversations.md`).

Still binding, from 2026-11-17: every host runs its own conversations
(`todos/remote.md`). So each host gets its own Pi Roam, not one for all.

## The order

| Step | Spec | Done when |
|---|---|---|
| 1. Roam as a service beside pier, with Claude | here, below | Will can use it from a browser on thenixbeast |
| 2. The terminal client on Roam | `roam-terminal.md` | Will can work in it in a tmux pane |
| 3. The conversations | `roam-conversations.md` | pier's are in Roam, and checked |
| | **From here Roam is Will's daily driver** | |
| 4. The environment and credentials plugin | `roam-environment.md` | A Roam session's commands run under pier's contract |
| 5. pier's daemon retires | here, below | The host code is deleted |

After step 3, what daily use asks for comes first, what's left in `roam-terminal.md`
included. Step 4 is the largest thing known to be missing by then.

`tailnet-https.md` stands apart: the phone and other hosts' browsers need it, and no
step here does. So does `roam-agent-terminals.md`, which needs step 4.

pier gets fixes and pi updates, and no new host features.

## Between steps 3 and 4: without the contract

Roam's `bash` gets the service's environment, the same in every project. What stands in
until the plugin is there:

- **direnv and devenv:** an instruction in Roam's global AGENTS.md
  (`~/.config/pi/AGENTS.md`): in a project with an `.envrc`, run commands through `direnv
  exec . <command>`. The model has to remember it, and a new worktree's `.envrc` has to be
  allowed by hand, which pier did itself.
- **The service's own environment** is the only filter: the login shell's base variables and
  `GIT_CONFIG_GLOBAL`, with no `SSH_AUTH_SOCK`, no display and no session bus.
- **GitHub:** the token's file, through git (below). The agents' SSH key waits for the plugin.
- **No redaction:** a secret a command prints goes into the transcript.

None of it was tried. `direnv exec` in particular is to be checked from a Roam session in
step 1.

## Step 1: the service

What was checked (evidence, "Running it"): the npm package runs on NixOS on Nix's Node
26.15.1, with no native build, and starts in about a second.

- **Node:** Roam needs 26.15.1 or newer. pier's devenv had 26.14.0 on 2026-12-29, so
  the package names its own Node.
- **The package:** built in dotfiles, pinned to one version, as pier is. Others' Nix
  packages exist to read (`AodhanHayter/pi-roam-nix` uses Earendil's own build pieces);
  using one would put its author in the update path.
- **The unit:** `pi-roam server` in the foreground, as a user service, with
  `KillMode=control-group`: a killed worker's `bash` outlives it (evidence, "Crashes").
- **A clean environment for the unit.** Roam's own `bash`, terminals, MCP programs and
  git get the server's variables. Until step 4 that's the only guard (above), and after
  it, the one for what the plugin doesn't cover.
- **The agents' terminal tools off**, as decided (`roam-environment.md`): without the
  plugin they'd differ little from `bash`, but an agent could type into Will's windows.
  **Not by `pi.json`:** Roam 1.12.0 refuses a value or a lock for `pi.terminals.tools`
  (`pi-roam config check`, 2026-12-30). Until step 4 they're switched off by hand, once per
  host: Global's Settings, Agent tools, Terminal tools. Roam keeps that, and a session's own
  agents can't switch them back. `plugins.off` would take people's terminals too.
- **Configuration from Nix:** Roam reads `~/.config/pi/server/default/` and never writes
  there.
- **Claude:** the provider plugin is built: `roam/claude-code/`, its README, and
  `npm run gate:roam`. pier's package carries it (`npm run build`), so dotfiles names
  `<pier>/lib/node_modules/pier/roam/claude-code` as a plugin source. It takes `claude` from
  `PI_CLAUDE_CODE_COMMAND`, as pier's service sets it. `pi.json` makes Opus 5.6 the default
  (the README has the lines). What was left out is in `roam-later.md`.
- **GitHub:** the agents' git config gets a credential helper that reads the agents' token
  from its file, so `git push` works in every project and the value is in no variable.
  `gh` needs it in a variable, so it goes through a small wrapper that sets it for `gh`
  alone. pier grants that token everywhere already, so what's lost until step 4 is the
  redaction, and the record of which calls had it.

## Step 5: retiring the daemon

When Will has worked in the Roam client for a while and misses nothing he needs. It
doesn't have to wait for step 4. Then
`src/host/`'s daemon, protocol, store backup and old client go, with the gate's parts
that drive the daemon. `pier.sqlite` stays on disk until he says otherwise.

What pier does that Roam doesn't, known on 2026-12-29:

- `/fork` and `/tree` (decided, above).
- **A run goes on by itself after its worker process crashes.** Roam resumed runs by
  itself after a server restart. After a worker alone was killed, a run hadn't gone on
  30 s later with nobody attached, and did once somebody opened it (one trial).
- Conversation numbers, and `/done`, which is nearest to Roam's archive
  (`roam-terminal.md`).

## What would change the plan

- Roam comes to need Radius, or drops self-hosting: pier stays (`docs/vision.md`).
- Roam's own terminal client ships before step 2 is built: compare it first.
- Anthropic bills `claude -p` apart from the subscription (paused since June 2026):
  that hits pier and Roam alike.
