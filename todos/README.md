# Outstanding work

Transient work specs. Each is self-contained: enough verified context to start a
session cold, plus a prompt to open with.

These are **not** documentation of what's built; that lives in
[`README.md`](../README.md), [`AGENTS.md`](../AGENTS.md) and [`docs/`](../docs/), which
describe pier as it is now. When a piece of work lands, whatever it leaves behind that
is permanently true gets written there, and the spec here is deleted, with its evidence
file. A file sitting in this directory means the work has not been done.

The two age differently. Documentation is corrected whenever pier changes. A spec is a
point-in-time artefact, most useful the day it's written and misleading once acted on,
so it's removed rather than left to rot. Git keeps every deleted spec:
`git log --diff-filter=D -- todos/<name>.md`.

## Open

**[roam.md](roam.md) — moving to Pi Roam: the order, and what it takes**
Decided by Will on 2026-12-29, after Roam's first release: pier becomes his Roam plugins,
his Nix module and a terminal client. **Start here.** It orders the next three specs, so
that Will works in Roam as soon as he can, and holds the first step, the service, and the
last, the daemon's retirement. What was tried is in `roam.evidence.md`.

**[roam-terminal.md](roam-terminal.md) — the terminal client, on Roam**
Step 2. Built, as `pier roam`, for Will to work in. Left: what he finds, and another host
through SSH. Without `/fork` and `/tree`, which wait for upstream (Will, 2026-12-29).

**[roam-conversations.md](roam-conversations.md) — pier's conversations, into Roam**
Step 3, asked for by Will on 2026-12-29. Tried on a copy: 88 of 88 imported.

**[roam-environment.md](roam-environment.md) — the environment contract and credentials, as a Roam plugin**
Step 4, once Will works in Roam (his order, 2026-12-30). Roam gives an agent's commands
the server's whole environment and reads no project's direnv. The core of the design is
tried.

**[roam-agent-terminals.md](roam-agent-terminals.md) — agents' terminals in Roam, under the contract**
Asked for by Will on 2026-12-29, for later: the shells an agent keeps open are switched off
until they run with the same variables and credential rules as `bash`. Needs the plugin
above first.

**[roam-later.md](roam-later.md) — Roam: noted for later**
What was left out or noticed while building, none of it holding up the move: a list to pick
from once Will works in Roam, not a plan.

**[tailnet-https.md](tailnet-https.md) — HTTPS on the tailnet, for Roam's page**
What the phone needs: by a tailnet name, Roam answers only over HTTPS. Replaces the spec
for a web UI of pier's own.

**[upstream.md](upstream.md) — changes to raise upstream, on hold**
The gaps pier works around (an idle release in Durable, pi's theme exports, a working
directory in pi-claude-code, pi-tui's private members), each with what would replace
its workaround. On hold by Will's decision on 2026-11-24, until pier has settled.

**[remote.md](remote.md) — reaching another host's conversations over SSH**
Decided by Will from 2026-11-17: remote attach, both directions, SSH run by each client
(`pier proxy`), starting conversations on another pier, `pier connect` remembering piers
that name themselves. On hold since 2026-12-29: its decisions stand, and the Roam client
builds them its own way (`roam-terminal.md`).

**[environment.md](environment.md) — the environment contract: what a conversation's tools run with**
Asked for by Will on 2026-11-24: define an environment's parts as a contract, keep
everything else from tools, then choose each part's source. Decided that day: panes stop
passing their whole environment (reversing 2026-10-29), an allowlist, four groups, base
variables from the login shell, a project's `.env` passing as it is, a daemon-owned
YAML config with a schema, the model told of secrets, `/cd` and the date by a note.
Steps 1, 2 and 5 (the config, the contract, the agents' credentials) are released in
0.10.0 and live on both hosts; steps 3 and 4 remain. The research and measurements are
in `environment.evidence.md`.

**[credentials.md](credentials.md) — credentials: principles first, then a design**
Asked for by Will on 2026-11-24: a system that a project's secrets can move into from
`.env`, for stronger control, with its principles settled before its design. Thirteen
proposed principles, the tiers he chose, and the design questions that follow.

**[navigation.md](navigation.md) — navigating conversations: states, the resume dialogue, flipping**
Asked for by Will on 2026-12-02. Built and released in 0.9.0 and 0.9.1: states from
read marks as p4's, `/done` and `/name` with tools for the model, the resume dialogue
grouped by state, titles and the bell for tmux. ← on an empty editor is the one key
(Will, 2026-12-29; Ctrl+R removed). Left: whether the two tools go behind code mode, for
Will to decide; then the spec and `navigation.evidence.md` are deleted.

## Writing a spec

Every spec's work happens within `docs/principles.md`; a spec that needs to step
outside it says so, and why, for Will to decide.

What makes these useful when opened cold, months later (after vulcanus-proxmox's
`todos/README.md`, which works the same way):

- **Every line is read as context.** A session opens a spec by reading all of it and
  carries it to the end, so a line that neither helps the next session act nor stops
  it repeating a mistake costs every session after. What belongs: the opening prompt,
  where things stand, the decisions that bind the work, the plan, what was rejected and
  why, the wrong turns it could repeat, and what "done" means.
- **A spec is the present plan, not the conversation that made it.** The questions
  asked, the options weighed and the drafts superseded go in the evidence file; the
  spec keeps the conclusion. When a decision replaces a proposal, the proposal comes
  out of the spec.
- **Evidence goes beside the spec, in `<name>.evidence.md`.** Research, measurements,
  check results, transcripts of a decision's discussion: what a conclusion rests on,
  rather than the conclusion. The spec states the conclusion and names the evidence
  section; a session opens the evidence only to re-examine one. It's not a spec, has no
  opening prompt, and is deleted with its spec.
- **Include the prompt.** The literal text to open a session with, at the top. It says
  whether to build or to put questions to Will first.
- **State what was verified and when.** "Verified 2026-10-21" beats an assertion with
  no provenance. Anything not checked should say so.
- **Note decisions already made, and by whom.** Where Will has expressed a preference,
  record it verbatim, dated, so it is not relitigated.
- **Record why, not just what.** A short "rejected, and why" stops a future session
  re-proposing what was ruled out.
- **Correct in place.** When a finding is overturned, rewrite the passage to say what
  is true rather than appending a correction beneath it, so no reader has to reconcile
  a claim with its refutation. A mistake a later session could plausibly make again
  also goes under the wrong turns.
- **Be honest about wrong turns.** Inheriting bad reasoning is worse than inheriting no
  reasoning.
- **Collapse finished work to what still binds.** When a step lands, its working comes
  out of the spec; what stays is what later steps depend on, and where the result is
  now written down. The commits carry the rest.
- **Point at `docs/` rather than restate it.** Once a step has written its permanent
  facts into `docs/` or `README.md`, the spec names the place. Two copies drift, and
  the spec's is the one that rots.
- **A spec's measurements go in `captures/<topic>/`** (AGENTS.md, "Captures"), not in
  `/tmp`, and its evidence quotes what they showed: a later session needs the
  conclusion, not the script. Only a check something runs again, a step of
  `docs/updating.md` or of a spec's plan, goes in `scripts/` or `bench/`, saying at its
  top what it checks and how to run it.
