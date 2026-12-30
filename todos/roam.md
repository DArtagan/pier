# Moving to Pi Roam: the order, and what it takes

## Opening prompt

> Read `AGENTS.md`, `docs/vision.md` and `docs/principles.md`, then this spec. It holds
> the order of the move and the step that has no spec of its own (step 2, the service).
> Find the first step not done and open its spec. Put that step's open questions to
> Will before building. Record his answers verbatim and dated. Open
> `roam.evidence.md` only to re-examine a conclusion; re-run its check first if Roam's
> version has moved.

Written 2026-12-29. Pi Roam, which was p4, had its first public release on 2026-12-21,
as an alpha (`@earendil-works/pi-roam` on npm). What it is: `docs/upstream.md`, "Pi Roam".

## Decided

Will, 2026-12-29:

- **The direction and the order below**, as Claude proposed them, with
  `/fork` and `/tree` left out: *"Yes please."* pier becomes Will's Roam plugins, his Nix
  module and a thin terminal client. Its daemon retires.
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
| 1. The environment and credentials plugin | `roam-environment.md` | A Roam session's commands run under pier's contract |
| 2. Roam as a service beside pier | here, below | Will can use it from a browser on thenixbeast, with Claude |
| 3. The terminal client on Roam | `roam-terminal.md` | It's what Will opens in a tmux pane |
| 4. The conversations | `roam-conversations.md` | pier's are in Roam, and checked |
| 5. pier's daemon retires | here, below | The host code is deleted |

`tailnet-https.md` stands apart: the phone and other hosts' browsers need it, and no
step here does.

Until step 5, pier is what Will works in. It gets fixes and pi updates, and no new host
features.

## Step 2: the service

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
  git get the server's variables, so the fewer it has, the less the plugin of step 1
  has to be the only guard.
- **Configuration from Nix:** Roam reads `~/.config/pi/server/default/` and never writes
  there.
- **Claude:** a provider plugin. pier's pinned pi-claude-code worked unmodified behind
  one of about 60 lines (evidence, "Claude"). It needs, beyond that: the models Claude
  Code lists, a login status, and the working directory (Claude is told the server's,
  the gap `ConversationDirectories` works around in pier).

### Open questions for Will

1. **Whose Claude provider?** Claude's proposal: a plugin of our own around
   pi-claude-code, pinned as pier pins it. The alternative is Daniel Griesser's
   `ultimate.claude-code`: the most complete (it shows the plan's usage and fixes
   replay faults), but a changed copy of pi-claude-code by a third party, which would
   run Will's login. Read, not run.
2. **One host or both** to start with? The proposal is thenixbeast alone.

## Step 5: retiring the daemon

When Will has worked in the Roam client for a while and misses nothing he needs. Then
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
- Roam's own terminal client ships before step 3 is built: compare it first.
- Anthropic bills `claude -p` apart from the subscription (paused since June 2026):
  that hits pier and Roam alike.
