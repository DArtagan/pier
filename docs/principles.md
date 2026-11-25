# pier's principles

Every piece of work on pier happens within these. They're the principles it has been
built under and the ones it learned along the way, mostly between 2026-10-28 and
2026-11-13. A change that would break one needs Will's decision first, recorded here
when he makes it.

Why pier exists is in `docs/vision.md`. Facts about Durable and pi-claude-code that
these rest on are in `AGENTS.md` and `docs/upstream.md`; the history behind them is in
`docs/history.md`.

## 1. pier is a thin bridge, not a product

- **Why pier exists:** to use pi on Pi Durable now, from tmux panes on one host, while
  Earendil builds the real thing. Will's aim (2026-10-28) is to separate the interface
  from the harness, reach it from terminal, web and phone, isolate agents'
  environments, and perhaps orchestrate them. Earendil's p4 is designing exactly that
  (p3, "Pi Roam", until it was replaced by p4 on 2026-12-04; `docs/upstream.md`).
- **Build the very thin slice** (Will, 2026-11-13). Build only what daily use asks
  for. Don't build what p4 is centred on (a plugin system, several users, Radius,
  public exposure) unless Will decides an exception, recorded here with its reason and
  limits.
- **Exception: a web UI** (Will, 2026-11-16: *"we do want to build it as what the
  future Earendil will be making is unclear and I'd like it sooner"*).
  - It's built on Elanor.
  - It's reachable on this machine and over the tailnet, and the phone is
    first-class (*"by phone is very important"*).
  - It brings the sign-in it needs, chosen after a deep dive into the options
    (`todos/web.md`).
  - It doesn't bring several users, public exposure or Radius.
- **What Earendil covers, pier gives up.** When Earendil ships something that covers
  most of the same ground as a part of pier (p4's web UI, a terminal client, its
  sessions), deprecate pier's part and remove it, keeping pier as thin as possible
  (Will, 2026-11-16, of the web UI).
- **Ask of every addition:** is it needed for daily use now? And will it carry over
  to p4, or be cheap to throw away? If neither, it waits.
- **Prefer less pier.** When an upstream piece does the job, use it and delete pier's
  own:
  - pi-claude-code replaced pier's bridge shim.
  - Durable's `ConversationTranscript` keeps the client's transcript.
  - pi-tui and pi's themes draw the terminal client.

## 2. Build so it carries over to p4

- **Target the shape of Earendil's app, never its API** (Will, 2026-12-06: *"Yes, at
  the moment that approach feels best."*). p3 lived three weeks and its plugin API was
  replaced wholesale by p4's; pier, built on the layers below the app, didn't break.
  So pier's layer is made of what every Earendil app has taken as it is (Durable
  extensions, pi-ai providers, Durable documents), and pier builds no adapter for an
  unreleased app's API: a p4 plugin is written when p4 publishes a release, not
  before.
- **Agent behaviour goes in Durable extensions** (prompt sections, tools, hooks), and
  pier's state in **Durable documents**, never in daemon code. p4 takes Durable's
  tools, sections and hooks as they are, inside a plugin's harness part. They live in
  `src/layer/`, which never imports `src/host/` (`test/layer.test.ts` checks).
- **Every tool says whether it may rerun** (Will, 2026-12-06: *"Sounds great."*;
  p4's rule). A tool that only reads declares `replay: "safe"`, so a crash mid-call
  reruns it; one that changes anything keeps Durable's default, so a crash answers the
  model `interrupted` instead of running it twice. Durable's own coding tools declare
  none, so `read` is answered `interrupted` too; that's upstream's choice.
- **Code mode is decided when the first of Will's tools lands** (Will, 2026-12-06:
  *"When our first tool lands."*). p4 puts every tool but read, write, edit, bash and
  subagent behind Durable's code mode. What it is, what it costs, and what's unknown of
  it through Claude Code: `docs/upstream.md`, "Code mode, for that decision".
- **pier's stored data is versioned** (Will, 2026-12-06: *"Yes please."*; p4's
  `docs/data.md`). A change to the shape of a document pier stores bumps its
  `version`, with a `migrate` and a test that opens a store written before it.
  Nothing stored is changed in place:
  - **A shipped version is fixed**, however small the change. Changing what version 1
    means, rather than adding version 2, leaves every existing store at a version 1
    the code no longer reads: p4 dropped a column at version 1 "in place", and every
    store written before then refused to open.
  - **Every older version stays readable, and a shipped step is never edited**
    (Will, 2026-12-06: *"yes please"*). Durable calls one `migrate(value,
    fromVersion)` from whatever version was stored, so it's written as steps (1 to 2,
    then 2 to 3, …), each kept as it shipped, and a store at any older version takes
    every step since. Editing a shipped step would leave stores that took the old
    one and stores that take the new one differing, with nothing to say which is
    which.
  - **Before a Durable store change, a copy.** Before pier first runs on a release
    that raises Durable's own store version (`durable_schema`), the store is copied,
    since the release before can't open it after. The daemon does it itself, on
    every host, because updates arrive by system updates with nobody there to do it
    by hand, and `pier restore` puts it back (README, "Going back to an older
    pier"). It's for going back after an upgrade only: backing up the data is the
    user's concern, not pier's (Will, 2026-12-06: *"Managing the user's disk backups
    is not our concern. This backup is only for the purpose of ensuring upgrades go
    smoothly."*).
- **Providers are plain pi-ai providers.** Nothing leans on pi's old extension API,
  which p3 called "a catalogue of what users wanted, not a model". p4's model providers
  take a pi-ai `Provider` as their request code.
- **Clients render Durable's own view:** state, not events. The protocol is an
  envelope around it, and the transport a thin adapter under it.
- **Expect to throw away** the daemon, the socket, the envelope, the CLI, the terminal
  client, the web UI and the SQLite file. Treat conversations as disposable; moving
  them to p4 would take a conversion.

## 3. Upstream first, and current

- **Earendil's choices are the default.** Work around one only when daily use needs
  it, and then:
  - keep the workaround in one place;
  - say in its comment that it's a workaround, and what upstream change would replace
    it (as `src/layer/claude-code.ts` does for Claude Code's directory);
  - offer to raise the gap upstream. Raising it is outward-facing, so ask Will first.
- **No patched or forked dependencies** where a contained workaround will do. A
  patched npm package complicates packaging, and a fork is one more thing to keep up.
- **Pin exactly, bump deliberately.** Every `@earendil-works/*` package is pinned to
  one release, and pi-claude-code to one commit. Durable is experimental, and breaking
  changes land in minor releases, and in patch releases too. To bump:
  1. Read the changelogs of durable, chord, ai, coding-agent and tui, and pi-claude-code's
     commits.
  2. Re-check what pier's docs and specs claim against them.
  3. Run the tests and the gate.

  `docs/updating.md` spells this out.
- **pier's versions are its own.** It builds from its own lockfile, not from the pi
  nixpkgs ships.
- **Watch Earendil's direction.** Before building a new piece, read what's new in
  `apps/p4/docs/` on pi's `main` (its README, process, decisions). Record what changes
  pier's course in `docs/upstream.md`.
- **Read the source, from a tagged clone.** npm ships `dist/` only. Verify against code
  and changelogs; don't assume from names or old docs.

## 4. Local, minimal, and Will's own

- **Local first.**
  - Data lives in one SQLite file on the host, which Will backs up.
  - Other hosts and the phone reach pier over SSH and the tailnet.
  - No hosted service sits in the path: not Radius, which Pi Roam leans on for remote
    access, backups and sign-in.
  - Claude comes through Claude Code, on Will's subscription.
- **One daemon per host, one storage.**
  - Terminal clients connect over a Unix socket, guarded by file permissions.
  - The web UI's listener is on loopback and the tailnet only, never a public
    interface, and nothing is reachable there without signing in.
  - Its socket and state directories are private.
  - Each conversation's tools run with the environment contract's variables only
    (README, "The environment tools run with"): an allowlist, never a pane's
    environment (Will, 2026-11-24, reversing 2026-10-29's whole environment).
- **Use what the environment already has** instead of building equivalents: Nix and
  devenv, systemd (for supervision and the cgroup kill), tmux, SSH.
- **Few dependencies, all pinned, all fetchable without git or SSH:** tarballs, not
  git URLs, so CI and Nix can build without keys.
- **Classic pi stays installed and working** alongside pier, until pier replaces it
  by Will's decision.

## 5. Evidence, not assumption

- **Claims are backed by running things, and say when.** "Verified 2026-11-13" beats an
  assertion. What wasn't tested is reported as such.
- **Choose the check by what changed:**

  | When this changes | Check with |
  |---|---|
  | The provider, pi's version, or how pier drives the Harness | The gate, against real Claude. It costs about twenty Opus turns, so not routinely. |
  | Anything else | Offline tests with a faux model, over a real socket and real SQLite |
  | What a person sees | A run by hand with real Claude, in tmux |

- **A check that can't fail checks nothing.** After writing a test for a fix, disable
  the fix and watch the test fail. Two of this project's checks were vacuous before
  that was done:
  - The crash test killed the host before the tool had started.
  - "Nothing left running" passed only because nothing had started.
- **Measure before worrying, and before reassuring.** The prompt-cache concern was
  settled by measuring an idle conversation, not by reasoning about it.

## 6. Hard-won constraints

Each cost a failure to learn. Detail is in `AGENTS.md`; new work must respect them.

- **Signals:** an invocation's abort signal fires when the invocation ends, normally
  too. Nothing that outlives a task phase may hold it.
- **Shown is not stored:** Durable shows streamed output and a tool's `running` status
  before storing them. A crash can rerun a call that looked as if it had started.
- **Process groups:** tools and Claude Code run detached, in process groups of their
  own. Only a control-group kill reaps them, so the service must keep
  `KillMode=control-group`.
- **IDs:** Durable's ids share one counter across all records. Never show them to
  people; pier numbers conversations itself.
- **Directories:** Claude Code reports its own working directory to the model, so each
  request runs in its conversation's directory.
- **pier's document kinds are frozen** (Will, 2026-12-06: *"Let's take your suggested
  middle-way approach."*). Durable finds a document by its kind, and a document stored
  under an old kind is ignored, without an error, so renaming one silently drops what
  it held: every conversation's number (`pier.numbers`), each fork's parent
  (`pier.fork`), each conversation's environment (`pier.client-env`), its name, done
  mark and read mark (`pier.conversation`). The tests use
  fresh stores and wouldn't notice. So none is renamed. A kind is replaced only by work
  that changes what it holds anyway, and then deliberately: by a new kind, with code
  that carries the old one's data across in one commit at start, or a decision that
  the old data isn't wanted, and a test against a store written before. The one such
  replacement planned is `pier.client-env`, which `todos/environment.md` removes for its
  contract. Extension names and prompt section keys aren't frozen: renaming a section
  key costs one prompt-cache rewrite per conversation, and loses nothing.

## 7. How work is done

- **Will decides direction.**
  - Record his decisions verbatim and dated, in the spec they affect.
  - Mark Claude's proposals as proposals until he agrees.
  - Don't relitigate a decision unless new facts change it. Then present the facts and
    let him decide again, as with the bridge (indispensable on 2026-10-28, replaced on
    2026-11-13).
- **Outward-facing actions need his OK each time:** pushing, pull requests,
  releases, upstream issues, anything published. An OK for one push isn't one for the
  next.
- **Specs in `todos/`** carry the present plan, verified context and an opening prompt,
  with the evidence behind them in a file beside each, and are deleted when their work
  lands. What stays true moves to `README.md`, `AGENTS.md` or `docs/`, which describe
  pier as it is (`todos/README.md`, `docs/README.md`).
- **Commits are Conventional Commits**, each passing the hooks on its own.
  - When a hook rewrites files, stage them and make a fresh commit; never amend
    blindly.
  - Check what a commit holds afterwards.
- **Report faithfully.** Say what failed, what was skipped, and what was guessed,
  plainly, alongside what worked.
