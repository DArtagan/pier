# AGENTS.md

Guidance for coding agents working in this repository.

## Overview

pier runs pi on Pi Durable (`@earendil-works/pi-durable`): one daemon per host owns
every session, and clients attach to it. TypeScript on Node 26, run directly with
Node's type stripping in development; `npm run build` compiles it for packaging.
Claude is reached through Claude Code, with Earendil's pi-claude-code provider. See
`README.md` for the layout.

**Read `docs/vision.md` and `docs/principles.md` first.** The vision says what pier is
for; all work happens within the principles: keep pier thin, build so it carries over
to Earendil's Pi Roam, stay upstream-first and current, keep it local and minimal, back
claims with evidence, and leave direction to Will. pier is moving onto Roam, in the order
`todos/roam.md` gives; its own host gets fixes and pi updates, and no new features. Code
that carries over goes in `src/layer/`, which must never import `src/host/`
(`test/layer.test.ts`).

**Change files with the edit tool**, not `sed`, `python` or other scripts: an edit
shows exactly what changed, and fails loudly when its text doesn't match.

## Commands

- `direnv allow` once (or `devenv shell`): Node, npm install, and the git hooks.
- `npm test`: offline unit tests (vitest). `npm run check`: `tsc --noEmit`. Both run as
  pre-commit hooks, alongside biome, nixfmt, deadnix, statix, shellcheck and the
  whitespace fixers. `devenv test` runs both, and the build.
- `npm run lint`: biome on `src/`, `test/`, `scripts/` and `bench/`; `npm run lint -- --write`
  fixes what it can. biome comes from devenv's Nix packages, not npm, so **never run
  `npx biome`**: npx finds no biome in `node_modules` and fetches `biome` from npm, an
  unrelated environment-variable tool (it leaves a `~/.biome`). Not `biome check .`
  either: it parses the `.pre-commit-config.yaml` symlink as JSON and fails.
- `npm run build`: `tsc` compiles `src/` to `dist/`, which the `pier` bin runs. Node
  won't strip types under `node_modules`, where a package lands (`buildNpmPackage` in
  dotfiles). So nothing in `src/` may lean on type stripping at run time: no `.ts` file
  read, or imported from outside `src/` (pi-claude-code's go through jiti).
- `npm run gate`: the gate, against the real Claude Code. It costs about twenty Opus
  turns on Will's subscription, and takes about fifteen minutes (a 6-minute idle
  measures the prompt cache; `PIER_GATE_IDLE_MINUTES=0` skips it). Run it when the
  provider, pi's version, or how pier drives the Harness changes, not as a matter of
  routine. It runs on an agent dir of its own (`PI_CODING_AGENT_DIR`).
- `npm run test:roam`: the Roam plugins in `roam/` and the client of `pier roam`
  (`test/roam/`), offline, in Roam's own test server (`node:test`, not vitest). `npm run gate:roam`: the Claude Code plugin against the real
  Claude Code, about ten Opus turns, on Node 26.15.1 or newer. Run it when pi-claude-code's
  commit, Roam's version or that plugin changes.
- **Larger changes go on a branch in a worktree under `.worktrees/`** (gitignored):
  `git worktree add -b <branch> .worktrees/<branch> main`. It's on GitHub as
  `DArtagan/pier`; merge through a pull request, where CI runs `devenv test`.
- **Reply to review comments on a pull request; never resolve the threads.** Will
  resolves each one himself once he has read the reply.
- **Commits are [Conventional Commits](https://www.conventionalcommits.org/)**, checked
  by the `convco` hook: release-please makes versions and `CHANGELOG.md` from them. Only
  `feat`, `fix`, `perf` and `revert` cut a release. A pull request with a conventional
  title is squashed, and lists several changelog notes in a commit-override block at the
  end of its body; never name that block's marker anywhere else in the body. See
  `docs/releasing.md`, "Merging a pull request".

## Working with Pi Durable

- **Experimental, and pinned.** Every `@earendil-works/*` package is pinned exactly,
  all to one release (1.12.0). It needn't match the pi nixpkgs ships: pier gets its
  packages from its own lockfile (see README, "Versions"). Breaking changes land in
  minor releases (1.5.0 had about two dozen), and in patch releases too (1.6.1 had
  seven in Durable). Bump them together, by
  `docs/updating.md`: changelogs, pier's workarounds, Roam, then the tests and the gate.
- **Read the source from a clone, not npm.** The npm packages ship `dist/` only.
  `git clone --depth 1 --branch v<version> https://github.com/earendil-works/pi` into
  a directory of its own has every package's `src/`, Durable's `docs/spec.md` and
  runnable `test/examples/`, and Pi Roam (`apps/roam`, its `docs/README.md` first).
  Durable's README is the best overview; `docs/spec.md` is normative.
- **IDs are branded numbers**, not strings (`ConversationId`, `SubmissionId`, `EntryId`).
- **An invocation's `AbortSignal` aborts when the invocation ends**, normally too
  (`scheduler.ts`, `#end`). Anything that outlives one task phase must not hold it.
  (The pi-claude-bridge shim, now removed, had to work around this.)
- **Shown is not stored.** Streamed text, tool output and a tool's `running`
  status reach watches before storage, by up to `settings.progress.persistWithinMs`
  (1 s). A tool slot shows `running` before its intent is stored and the tool starts,
  so a crash then reruns the call. `observeCommits()` sees only stored commits.
- **Tools run in process groups of their own** (`NodeExecutionEnv` spawns them
  detached), so killing the host's process group leaves them running; only a
  control-group kill reaps them.
- **No event stream**: render `Conversation.watch()`, whose entries are a window,
  with `ConversationTranscript` for the rest of the history.
- More of how Durable behaves (crash recovery, storage, the provider session id, tools'
  environment, suspendable work) is in `docs/upstream.md`.

## Working with pi-claude-code

- It ships TypeScript under `node_modules`, which Node refuses to strip, so it's loaded
  with jiti (`src/layer/claude-code.ts`), as pi does. It isn't on npm: it's pinned to
  a commit as a GitHub tarball. To bump it, read its commits and `ARCHITECTURE.md`,
  change the commit in `package.json`, `npm install`, then run the tests and the gate.
- It runs `claude` from the PATH, or `PI_CLAUDE_CODE_COMMAND`, on Claude Code's own login
  (`claude auth login`). `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS` lets turns be billed to
  Extra Usage; without it they fail with a "Claude Code billing" error.
- Call pi-ai's `cleanupSessionResources(sessionId)` when a conversation goes idle:
  Durable does it only for every session at `harness.close()`, and a conversation's
  warm Claude Code process otherwise lingers (one kept a gate host alive for 40
  minutes).
- It starts Claude Code in `process.cwd()`, and Claude Code reports that to the model as
  its working directory. pier wraps the provider so that, inside a request,
  `process.cwd()` is the conversation's directory, which `ConversationDirectories`
  records; install that extension wherever the provider runs. Claude Code runs
  detached, in a process group of its own.
- Its own model list stops at what it knew when written; `refreshClaudeCodeModels()`
  asks Claude Code for the rest, as pi does at startup, and the daemon does it before
  it checks its default. A model's figures come from pi-ai's Anthropic list, so a model
  newer than pi-ai's gets $0 and a 200k window. Its discovery can wait for good (it
  listens for Claude Code's exit only after the output ends), so give it a deadline;
  a fake `claude` must close its output before it exits (`test/fake-claude.ts`).

## Working on Roam plugins

- A plugin imports Roam's `/v1` API alone. Its build refuses Chord, Durable's own tools,
  `import()`, `import.meta` and `process`-relative files, so an npm package that uses them
  is bundled first (`scripts/roam/bundle.ts` says how, for pi-claude-code).
- What the plugin shares with pier's daemon is in `src/layer/`, and reaches it through that
  bundle, since a plugin's folder has to hold all it imports: change it there, not in `roam/`.
- A session, or a project under default settings that name a model, is refused until the
  model's provider has listed it: tests wait for the list first.
- `apply` reloads a plugin whose built code changed: a comment alone changes nothing.
- `testServer` can't load a plugin from inside this repository, which has Roam in its
  `node_modules`: tests copy it to a folder of its own.

## Working on `pier roam`

- **Only `src/layer/roam/api.ts` imports Roam.** Another import of it would compile, and fail in
  the package, which has no Roam.
- **Entry ids are a session's own:** every session has a store, and its ids start over.
- **A list member** (`listOf`: a workspace's `children`, an agent's `settings`) has a value only
  while it's followed: `until`, a watch, or the hold's `follow`.
- **An archived session's holders aren't told.** Its row leaves its parent's `children`.
- **To try it by hand**, a Roam of your own touches no other: `pi-roam --dir <folder> start
  --port <n>` on Node 26.15.1, with `roam/claude-code/` in the folder's `plugins/` (after
  `npm run bundle:roam`), and `PIER_ROAM_DIR=<folder> npm run pier -- roam`. Set
  `PIER_STATE_DIR` too.

## Specs

`todos/` holds work not yet done: one spec per piece of work, the present plan with
verified context and an opening prompt, and beside it, if needed, the evidence it rests
on (`<name>.evidence.md`). Both are deleted once the work lands. See `todos/README.md`.

`docs/` describes pier as it is now, never what's planned; `docs/history.md` is the one
file there that isn't present tense. See `docs/README.md`.

**Code and docs say what is and why, not who decided it or when.** No "(Will, <date>)"
stamps, no quotes of a decision, no "written on" or "checked on" dates in code, tests,
scripts, the README or `docs/`: they don't help whoever maintains the code next, and they
go stale. Decisions, with who, when and their words, belong in the spec while it's open,
and the when and what of the lasting ones in `docs/history.md`. A version a fact was
read at (`read at 08a5468`, `pi 1.9.0`) is fine: it says what to re-check.

## Captures

What's pulled out of a running thing to study or compare goes under
`captures/<topic>/` at the root of the checkout doing the work: the gate's
`checks.json` and log, the wire sample's output, bench runs, a copy of the live store,
upstream clones. `.gitignore` excludes `captures/`,
because a capture holds whatever the process held (a store's conversations, tokens,
paths), and nobody reads a dump line by line before `git add`.

A capture lives as long as its checkout: `git worktree remove` deletes ignored files
without asking, so a worktree's captures go with it. What needs to outlast that, such
as the last gate's `checks.json` for the next update to compare with, is taken in the
main checkout (`~/repositories/pier/captures/`), or its figures quoted in `docs/` or a
spec.
