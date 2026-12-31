# pier's principles

Every piece of work on pier happens within these: the principles it has been built
under, and the ones it learned along the way. A change that would break one needs
Will's decision first; the principle is then changed here, and the decision recorded in
`docs/history.md`.

Why pier exists is in `docs/vision.md`. Facts about Durable and pi-claude-code that
these rest on are in `AGENTS.md` and `docs/upstream.md`; the decisions behind them, with
when they were made, are in `docs/history.md`.

## 1. pier is a thin bridge, not a product

- **Why pier exists:** to use pi on Pi Durable from tmux panes, until Earendil's Pi Roam
  does it well enough. The aim is to separate the interface from the harness, reach it
  from terminal, web and phone, isolate agents' environments, and perhaps orchestrate
  them. Roam is built for that (`docs/upstream.md`), and pier is moving onto it
  (`todos/roam.md`).
- **Build the very thin slice.** Build only what daily use asks for. Don't build what
  Roam is centred on (a web UI, a plugin system, several users, Radius, public exposure)
  unless Will decides an exception, recorded here with its reason and limits.
- **What Earendil covers, pier gives up.** When Earendil ships something that covers
  most of the same ground as a part of pier (its sessions, a terminal client),
  deprecate pier's part and remove it, keeping pier as thin as possible.
- **Ask of every addition:** is it needed for daily use now? And will it carry over
  to Roam, or be cheap to throw away? If neither, it waits.
- **Prefer less pier.** When an upstream piece does the job, use it and delete pier's
  own:
  - pi-claude-code replaced pier's bridge shim.
  - Durable's `ConversationTranscript` keeps the client's transcript.
  - pi-tui and pi's themes draw the terminal client.

## 2. Build so it carries over to Pi Roam

- **Keep what depends on Roam's API thin.** Roam is an alpha, and Earendil has replaced
  the plugin API of an app before; what pier had built on the layers below didn't
  break. So the substance goes in code that knows nothing of Roam (Durable
  extensions, pi-ai providers, plain functions), and a Roam plugin is a small wrapper
  around it, against the released `/v1` API only, pinned to the version it was tested
  on.
- **Agent behaviour goes in Durable extensions** (prompt sections, tools, hooks), and
  pier's state in **Durable documents**, never in daemon code. Roam takes Durable's
  tools, sections and hooks as they are, but a plugin's build refuses an import of
  Durable's own tools: it gets them from Roam's `/v1/worker`. They live in
  `src/layer/`, which never imports `src/host/` (`test/layer.test.ts` checks).
- **Every tool says whether it may rerun**, as Roam's do. A tool that only reads declares `replay: "safe"`, so a crash mid-call
  reruns it; one that changes anything keeps Durable's default, so a crash answers the
  model `interrupted` instead of running it twice. Durable's own coding tools declare
  none, so `read` is answered `interrupted` too; that's upstream's choice.
- **Code mode is decided when the first of Will's tools lands.** Roam puts almost every
  tool but read, write, edit and bash behind Durable's code mode. What it is, what it costs, and what's unknown of
  it through Claude Code: `docs/upstream.md`, "Code mode, for that decision".
- **pier's stored data is versioned**, as Roam's is (its `docs/data.md`). A change to the shape of a document pier stores bumps its
  `version`, with a `migrate` and a test that opens a store written before it.
  Nothing stored is changed in place:
  - **A shipped version is fixed**, however small the change. Changing what version 1
    means, rather than adding version 2, leaves every existing store at a version 1
    the code no longer reads: Earendil once dropped a column at version 1 "in place",
    and every store written before then refused to open.
  - **Every older version stays readable, and a shipped step is never edited.**
    Durable calls one `migrate(value,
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
    user's concern, not pier's.
- **Providers are plain pi-ai providers.** Nothing leans on pi's old extension API,
  which Earendil called "a catalogue of what users wanted, not a model". Roam's model
  providers take a pi-ai `Provider` as their request code.
- **Clients render Durable's own view:** state, not events. The protocol is an
  envelope around it, and the transport a thin adapter under it. Roam serves the same
  view, which is why the terminal client can move.
- **Expect to throw away** the daemon, the socket, the envelope, the CLI and the store's
  backups. The conversations are kept: they move to Roam through Durable's API
  (`todos/roam-conversations.md`).

## 3. Upstream first, and current

- **Earendil's choices are the default.** Work around one only when daily use needs
  it, and then:
  - keep the workaround in one place;
  - say in its comment that it's a workaround, and what upstream change would replace
    it (as `src/layer/claude-code-directories.ts` does for Claude Code's directory);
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
  `apps/roam/docs/` on pi's `main`, and look for a plugin that does it already. Record
  what changes pier's course in `docs/upstream.md`.
- **Read the source, from a tagged clone.** npm ships `dist/` only. Verify against code
  and changelogs; don't assume from names or old docs.

## 4. Local, minimal, and Will's own

- **Local first.**
  - Data lives in one SQLite file on the host, which Will backs up.
  - Other hosts and the phone reach pier over SSH and the tailnet.
  - No hosted service sits in the path: not Radius, which Pi Roam offers for remote
    access and works without.
  - Claude comes through Claude Code, on Will's subscription.
- **One server per host, with that host's conversations.**
  - pier's terminal clients connect over a Unix socket, guarded by file permissions.
  - Roam's listener is on loopback, reached from the tailnet through a proxy at most,
    never on a public interface, and nothing is reachable there without signing in.
  - Its socket and state directories are private.
  - Each conversation's tools run with the environment contract's variables only
    (README, "The environment tools run with"): an allowlist, never a pane's
    environment.
- **A conversation's directory is chosen by a person, and nothing stands in for it.** What a
  conversation may use follows from its directory: the project's environment, its
  instructions and skills, and the credentials granted there. So a directory guessed at is
  access guessed at. When it's gone, as a removed worktree is, requests and new conversations
  are refused, with why: never moved to the directory above, the home directory or the
  server's. A person moves a conversation, and sees what it gains by it.
- **Use what the environment already has** instead of building equivalents: Nix and
  devenv, systemd (for supervision and the cgroup kill), tmux, SSH.
- **Few dependencies, all pinned, all fetchable without git or SSH:** tarballs, not
  git URLs, so CI and Nix can build without keys.
- **Classic pi stays installed and working** alongside pier, until pier replaces it
  by Will's decision.

## 5. Evidence, not assumption

- **Claims are backed by running things.** A claim says what was run, and on what
  version: "checked against pi 1.9.0" beats an assertion. What wasn't tested is reported
  as such. In a spec or a report, say when too; in code and docs, the version is what
  tells the next reader what to re-check.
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
- **pier's document kinds are frozen.** Durable finds a document by its kind, and a document stored
  under an old kind is ignored, without an error, so renaming one silently drops what
  it held: every conversation's number (`pier.numbers`), each fork's parent
  (`pier.fork`), each conversation's environment (`pier.client-env`), its name, done
  mark and read mark (`pier.conversation`). The tests use
  fresh stores and wouldn't notice. So none is renamed. A kind is replaced only by work
  that changes what it holds anyway, and then deliberately: by a new kind, with code
  that carries the old one's data across in one commit at start, or a decision that
  the old data isn't wanted, and a test against a store written before. The one such
  replacement so far is `pier.client-env`, removed by the environment contract with
  nothing carried across (`test/daemon.test.ts` opens a store written before). Extension names and prompt section keys aren't frozen: renaming a section
  key costs one prompt-cache rewrite per conversation, and loses nothing.

## 7. How work is done

- **Will decides direction.**
  - Record his decisions verbatim and dated in the spec they affect, while it's open;
    when it lands, the when and what of a lasting one go in `docs/history.md`. Code,
    the README and the rest of `docs/` say what is and why, never who decided it or
    when (`AGENTS.md`, "Specs").
  - Mark Claude's proposals as proposals until he agrees.
  - Don't relitigate a decision unless new facts change it. Then present the facts and
    let him decide again, as with the bridge: indispensable at first, replaced once
    pi-claude-code passed the gate.
  - Where a request differs from what upstream does, say so before building it:
    differences from upstream are kept to the few he chooses.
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
