# Updating pier

How to move pier to a new pi release, and its other dependencies with it. Amend this
doc when an update teaches something new.

It carries out `docs/principles.md`, section 3 ("Pin exactly, bump deliberately"),
with three aims:

1. **Run on the latest official release.**
2. **Stay compatible with upstream.**
3. **Use as much of upstream as possible**, and let pier grow thinner where it can.

## Before you start

- **Work in a worktree**: `git worktree add -b pi-<version> .worktrees/pi-<version>
  main`. Leave `main`'s working tree alone; it may hold Will's uncommitted work.
- **Check what's published**, first, for `<new>`: `npm view
  @earendil-works/pi-durable time --json | tail -4`. The packages are released together,
  under one version. `<old>` is what `package.json` pins; `<new>` may skip a release
  (1.6.0 went straight to 1.7.0, past 1.6.1), so every changelog below runs from
  `<old>` to `<new>`, the releases between included.
- **Captures** go under `captures/` (`AGENTS.md`, "Captures"). What the next update
  reuses or compares against goes in the main checkout's, which outlives the worktree:

  ```bash
  KEEP=~/repositories/pier/captures  # kept between updates: upstream, gate checks
  RUN=$PWD/captures/update-<new>      # this update's, in the worktree: goes with it
  mkdir -p "$KEEP/upstream" "$KEEP/gate" "$RUN"
  ```

- **Clone upstream into `$KEEP/upstream`**, outside any package directory, then start
  the gate's prerequisites: nothing below needs it, but the slow parts can overlap.

  ```bash
  cd "$KEEP/upstream"
  git clone -q --depth 1 --branch v<old> https://github.com/earendil-works/pi pi-<old>
  git clone -q --depth 1 --branch v<new> https://github.com/earendil-works/pi pi-<new>
  git clone -q https://github.com/earendil-works/pi pi-main            # for p4
  git clone -q https://github.com/earendil-works/pi-claude-code pcc
  ```

  Two tagged clones let you diff exactly what changed in the files pier leans on. The
  clones stay between updates: `<old>`'s is the last update's `<new>`, and `git -C
  pi-main pull` and `git -C pcc pull` bring those up to date. Delete tags older than
  `<old>`.
- **What `<old>` to `<new>` touched**, as a map before reading, in the packages pier
  imports:

  ```bash
  diff -rq pi-<old>/packages pi-<new>/packages -x CHANGELOG.md -x test -x '*.test.ts' \
    | grep -E "packages/(durable|coding-agent|tui|ai|chord|schema)/src"
  ```

## 1. Read

Read everything before changing anything. Take notes as you go: they become the
commit messages, `docs/upstream.md`, and the report at the end.

- **The changelogs** of every package pier depends on, between the two versions:

  ```bash
  cd pi-<new>
  for p in durable chord ai coding-agent tui schema env; do
    echo "=== $p"
    awk '/^## \[<new>\]/{f=1} /^## \[<old>\]/{f=0} f' packages/$p/CHANGELOG.md
  done
  ```

  The awk range takes every release between the two, in one go. Breaking changes first;
  they land in patch releases too (1.6.1 had seven in Durable). Then read "Added" asking
  whether it does something pier does for itself, and "Fixed" asking whether pier has
  the same bug in its own copy of upstream's behaviour (1.7.0 fixed Alt+Enter with a
  menu open in pi's editor; pier caught the key ahead of the editor, so it had the bug
  too).
  A changelog can miss what matters to pier: a fix can land under no heading at all, or
  under another release's (1.7.0's Durable changelog is empty, its source not). So
  **grep the new source for every workaround's subject** (below), whatever the
  changelog says, and **diff Durable's `src/`** between the tags whatever its changelog
  says: it's what pier stands on.
- **What pier imports**, to know which changes touch it:

  ```bash
  grep -rhn "from \"@earendil-works\|earendil-works/[a-z-]*/dist" src test experiments | sort | uniq
  ```

- **The public entries**, diffed: `packages/coding-agent/src/index.ts`,
  `packages/durable/src/index.ts`, and each package's `exports` in `package.json`. A new
  export may replace something pier copies or imports by path.
- **pier's workarounds**, each against the new source. Each one names its upstream
  gap in a comment, so list them:

  ```bash
  grep -rn "Workaround\|not exported\|isn't exported\|private in its types\|by path" src
  ```

  For each: is the gap still there? Has the code pier copies or reaches into changed?
  Diff the upstream file between the two tags; a copy whose original changed needs
  bringing up to date. The comments carry no version: a workaround in the code is a gap
  that's still open. To find each original's file and see whether it changed, for the
  names the comments give:

  ```bash
  for sym in formatTokens getModelSearchText WorkingStatusIndicator \
      InteractiveThemeController createInteractiveTui createChatViewport \
      KEYBINDINGS getAssistantUsage; do
    for f in $(grep -rl "\(function\|class\|const\) $sym\b" pi-<new>/packages/*/src); do
      cmp -s "${f/pi-<new>/pi-<old>}" "$f" && echo "same $sym" || echo "CHANGED $sym $f"
    done
  done
  ```

  Beyond the copies, list where pier catches a key or event ahead of a pi component
  (`tui.addInputListener` in `src/host/tui.ts`) and check the component's own handling
  of it didn't change: pier's listener runs first, so it hides any fix.
- **pi-claude-code's commits** since the pinned one (`git -C pcc log --oneline <pin>..`)
  and its `ARCHITECTURE.md`. It isn't released; it's a commit pinned as a tarball.
- **Earendil's app**, on `main`: p4 since 2026-11-30 (p3 was removed on 2026-12-04).
  The last read's commit is in `docs/upstream.md`. First check which apps exist: an
  app can be replaced by another between two reads, as p3 was. p4 moves faster than p3
  did (1,389 commits in its first six days), so read its docs, not its log:

  ```bash
  cd pi-main
  ls apps; git log --format='%h %ci %s' --diff-filter=D <last read>..HEAD -- 'apps/*/package.json'
  git log --oneline <last read>..HEAD -- apps/p4 | wc -l
  git diff --stat <last read>..HEAD -- apps/p4/docs
  git diff <last read>..HEAD -- apps/p4/docs/README.md apps/p4/docs/process.md
  git ls-tree --name-only <last read> apps/p4/plugins; ls apps/p4/plugins
  grep -A2 '"engines"' apps/p4/package.json
  ```

  `things-decisions.md` is numbered, newest last: read the items added since the last
  read. `target-api.md` is 119k tokens; read by section (§25, open points; §26, what
  changed; §27, the order), never whole. Then the plugins that build what pier does:
  the harness, providers, environments, the prompt (instructions and skills), the
  transcript and the coding tools. A doc can stay unchanged while a plugin builds it
  otherwise (p3's skills, 2026-11-29). Look for what changes pier's course, and for what
  pier should follow now, such as p4's Node. Commit messages carry the reasons the docs
  leave out; the removal of p3 said only "p4 replaces it", and its why was in the
  decisions.
- **The other dependencies**: `npm outdated`, then each one's release notes (`curl -s
  https://api.github.com/repos/<owner>/<repo>/releases?per_page=3`). And the toolchain:
  Node's release lines (`https://nodejs.org/dist/index.json`; note a security release
  the devenv shell's Node is behind), and what devenv-nixpkgs offers.

## 2. Change

- **Bump every `@earendil-works/*` package together**, to the same exact version, in
  `package.json`, then `npm install`. Check that there's one copy of each:

  ```bash
  npm ls | grep earendil
  find node_modules -path "*/node_modules/@earendil-works/*/node_modules/@earendil-works/*" -maxdepth 6
  ```

  A second pi-ai would split its registries: pi-claude-code's cleanup would register on
  one copy, and Durable would call the other. pi-claude-code declares pi-ai and
  pi-coding-agent as peers, so it shares pier's.
- **Fix what the compiler finds** (`npm run check`), then **look for what it can't**.
  A breaking change can compile and still break pier: a component's output that
  upstream starts caching compiles wherever pier only reads it, and breaks anywhere
  pier changes it in place. Grep for each such pattern.
- **Remove what upstream now does**, when it's the same behaviour. Where upstream does
  only part of it, remove that part, and say in the remaining workaround's comment
  what's left of the gap.
- **Keep the tests' behaviour.** A test checks something pier is meant to do, and
  that stays wanted when upstream starts doing it. So when upstream takes code over,
  its test stays, checking that the behaviour still happens, whoever does it. A test
  that must change or go gets more scrutiny, not less:
  - Its reason goes in the commit message, and in the pull request's description, for
    Will to look at.
  - When code goes because upstream does it, check whether a test covered it. If none
    did, add one: it guards upstream's behaviour from here on.
  - Disable the fix and watch the new test fail (`docs/principles.md`, section 5). A
    test of upstream's behaviour can't be disabled in pier, so check it catches the
    absence by reading what it records.
- **Update the dependencies with it**: Node, the dev dependencies, the other runtime
  ones. Read their release notes for breaking changes and security fixes. Node follows
  p4's minimum. When Node's major changes, it changes in `devenv.nix`
  (`pkgs.nodejs_<n>`), `package.json`'s `engines`, `@types/node` and `AGENTS.md`.
- **devenv**: try `devenv update`, then `devenv shell -- node --version`. If the
  shell fails to build, `git checkout devenv.lock` and update inputs one at a time
  (`devenv update devenv`, `devenv update git-hooks`, `devenv update nixpkgs`), keeping
  the ones that build. devenv-nixpkgs' rolling branch can break a hook's build:
  convco's (libgit2-sys) fails at rolling `958ba64` (2026-11-16), on 2026-11-23 and
  2026-11-29. A nixpkgs held back for that says so in its commit, and the next update
  tries again. `devenv update` writes the lock without a final newline, which the
  end-of-file hook adds, failing the first commit: stage it again.
- **Run every check inside the devenv shell**, so it runs on its Node:
  `devenv shell -- bash -c 'npm run check && npm run lint && npm run build && npm test'`.
  Outside it, `node` is the system's, which may be another major. The shell's start
  runs `npm ci`, which fails while `package.json` and the lock disagree: `npm install`
  first.

## 3. Check

In order, cheapest first; stop and fix at the first failure.

1. `npm run check`, `npm run lint`, `npm run build`, `npm test`, in the devenv shell.
2. The experiments that run offline: `node experiments/wire/sample.ts` (the wire
   format) and `node --expose-gc experiments/transcript/bench.ts` (the client with a
   long transcript). Diff the sample's output with `main`'s, ignoring ids and times:

   ```bash
   node experiments/wire/sample.ts > "$RUN/wire-new.txt"
   (cd ~/repositories/pier && node experiments/wire/sample.ts) > "$RUN/wire-main.txt"
   strip() { sed -E 's/[0-9]{10,}//g; s/:[a-z0-9]{8,}"/"/g; s/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/<uuid>/g' "$1"; }
   diff <(strip "$RUN/wire-main.txt") <(strip "$RUN/wire-new.txt")
   ```

   Compare the bench with `main`'s on the same Node, alternating the two trees and
   running each at least twice: a tree's first run after a build can be a third slower
   (972 against 673 ms on 2026-11-29, 662 against 664 on the third). Record a change
   that holds in `docs/history.md`.
3. **The live store, copied**: an update that bumps a document's version can make the
   store unreadable by the old pier, so check the new one opens it, before it's let
   near the real one. Copy it with SQLite's `VACUUM INTO` (it reads a live database
   consistently; the system may have no `sqlite3`):

   ```bash
   COPY="$RUN/store"; mkdir -p "$COPY/state" "$COPY/run" && chmod 700 "$COPY/run"
   node -e 'const { DatabaseSync } = require("node:sqlite");
     const db = new DatabaseSync(process.env.HOME + "/.local/state/pier/pier.sqlite", { readOnly: true });
     db.prepare("VACUUM INTO ?").run(process.argv[1]);' "$COPY/state/pier.sqlite"
   PI_CLAUDE_CODE_COMMAND=false PIER_SOCKET="$COPY/run/pier.sock" \
     PIER_STATE_DIR="$COPY/state" node src/host/cli.ts daemon \
     > "$COPY/daemon.log" 2>&1 &
   PIER_SOCKET="$COPY/run/pier.sock" node src/host/cli.ts list --all
   ```

   Every conversation should list, and the daemon's log show no reports. Then stop it.
   `PI_CLAUDE_CODE_COMMAND=false` keeps the copy off real Claude: the daemon resumes
   every run the copy caught mid-way, and an update done in pier itself is one (tried
   2026-11-29: the run's generation failed at once, "Claude Code status check failed",
   and its bash call was interrupted, in the copy only).

   Read the copy's `durable_schema` before the new pier opens it and after. A release
   that raises it (1.8.0 took it from 2 to 3) leaves a store the old pier refuses: start
   the old pier on the migrated copy too (`cd ~/repositories/pier`, the same daemon
   command), expect the refusal, and say in the pull request that going back needs the
   backup. Then delete the copy.

   ```bash
   schema() { node -e 'const { DatabaseSync } = require("node:sqlite");
     console.log(new DatabaseSync(process.argv[1], { readOnly: true })
       .prepare("select version from durable_schema").get().version)' "$1"; }
   schema "$COPY/state/pier.sqlite"
   ```
4. **The gate**, `npm run gate`, in the devenv shell: required for a pi bump, a
   provider bump, or a Node bump (`docs/principles.md`, section 5). About fifteen
   minutes, on Will's subscription. It runs on its own state directory and agent dir,
   so start it in the background as soon as the tests pass, and write the docs while
   it runs:

   ```bash
   nohup devenv shell -- bash -c 'node --version; npm run gate' > "$RUN/gate.log" 2>&1 &
   ```

   Don't run `npm install` in the tree while it runs. Record its count, Node and Claude
   Code versions (`claude --version`) in the commit message, and the result in
   `docs/history.md`. The gate's own state directory is a `mkdtemp` in `/tmp`, named on
   the log's last line ("State: …"); keep its `checks.json` for the next update:
   `cp <state>/checks.json "$KEEP/gate/<new>.json"`. A count that differs from the last
   run's is worth explaining: compare the two.

   ```bash
   checks() { jq -r '.[] | "\(.ok) \(.group): \(.check)"' "$1"; }
   diff <(checks "$KEEP/gate/<old>.json") <(checks "$KEEP/gate/<new>.json")
   ```
5. **By hand, in tmux**, if what a person sees changed (pi-tui, the coding agent's
   components, the theme): a real conversation with tools, Ctrl+O, a menu, `/tree`.
   Say in the pull request whether this was done.

## 4. Record

- **Commits**: one per concern, each passing the hooks on its own. The pi bump is
  `feat: run on pi <version>` (it changes what pier runs on, and cuts a release); the
  toolchain is `build: …`; the docs are `docs: …`. Each message says what changed, why,
  and what was checked, on which Node. To commit the pi bump apart from the other
  dependencies after installing both, set the others back in `package.json` and run
  `npm install --package-lock-only`, which rewrites the lock alone and leaves
  `node_modules` (and a running gate) as it is; commit; then put them back.
- **`docs/upstream.md`**: brought up to date, so it says what's true of the versions
  pier now runs, and the commit p4 was read at. Replace what changed rather than
  adding a dated layer on top; keep history only where it makes a point (a store that
  can't go back to an older version).
- **README, `AGENTS.md`, `docs/principles.md`**: the pinned version, and every claim
  about upstream that changed. `grep -rn "<old version>" README.md AGENTS.md docs todos`
  finds the first. Specs in `todos/` that name the old version as evidence keep it: it's
  what they were checked against; change one only if the update changes what it says.
  `todos/upstream.md` is the exception: its gaps are re-checked on every update, so
  drop one that closed, and keep the rest's descriptions true. Version numbers belong
  where pier pins them, not in comments.
- **`docs/history.md`**: the gate's result, and anything that went wrong.
- **dotfiles** packages pier (`pkgs/pier/package.nix`). A Node change needs its
  `nodejs` changed there when the release carrying it is packaged; say so in the
  pull request. pier doesn't change dotfiles itself.

## 5. Report

Open a pull request for Will to review: always a branch, never `main`. The
description holds:

- What changed, by package, and what was checked (and what wasn't).
- Every test that was changed or removed, and why.
- What's waiting on Will, such as dotfiles' Node.
- **Whether the update is one-way**: whether it raises `durable_schema` (step 3). If it
  does, the description says so first, with the backup to take before the daemon
  restarts on it, by `VACUUM INTO`, as step 3 copies the store:

  ```bash
  node -e 'const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.env.HOME + "/.local/state/pier/pier.sqlite", { readOnly: true });
    db.prepare("VACUUM INTO ?").run(process.argv[1]);' \
    ~/.local/state/pier/pier-before-<new>.sqlite
  ```

  Going back is then: stop the daemon, put that file in place of `pier.sqlite`, delete
  `pier.sqlite-wal` and `pier.sqlite-shm` beside it (the store is in WAL mode, and the
  newer log would otherwise be replayed into the old file), and run the release before.
  What was written after the backup is lost. Tried 2026-12-06 on a copy: pier 1.8.0
  migrated the copy to schema 3; with the backup put back this way, pier at 1.7.0
  opened it and listed every conversation.
- **What pier could remove, if Will accepted upstream's behaviour where it differs.**
  For each part of pier that duplicates or works around upstream:
  - what it does;
  - what upstream offers instead, and how that differs, as a person would see it;
  - roughly how much code would go;
  - the risk.

  It's a proposal for Will to decide on, not a change.
