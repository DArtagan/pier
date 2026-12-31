# Updating pier

How to move pier to a new pi release, and its other dependencies with it. Amend this
doc when an update teaches something new, and the update script with it (section 6).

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
  ```

- **Bump the packages** (section 2, the first step) **and run the script**
  (`scripts/update/run.ts`), which does the mechanical steps of this doc and
  writes what it finds to `$RUN`:

  ```bash
  devenv shell -- node scripts/update/run.ts <old> <new>
  ```

  In order, each step a section below names:
  - **upstream**: clones `v<old>`, `v<new>`, pi's `main` (for Roam) and pi-claude-code into
    `$KEEP/upstream`, or pulls them; maps what changed in the packages pier imports
    (`touched.txt`); counts pi-claude-code's commits since its pin.
  - **changelogs**: every package's entries from `<old>` to `<new>` in
    `changelogs.md`, the releases between included. It counts the entries under
    "Breaking Changes" by package, beside what pier imports of each, and lists the
    entries, under any heading, that may raise a stored version ("is version 4").
  - **deps**: the other dependencies `npm outdated` lists, each with its newest GitHub
    release's first lines, and Node's newest releases on the shell's major, with
    Node's own security flag (`deps.txt`).
  - **workarounds**: finds each name pier's comments say it copies from pi ("as pi's
    `name`", "`name`; not exported"), and whether its *definition* changed
    (`workarounds.txt`); then the files pier loads by path (`test/pi-dist.test.ts`).
  - **wire**: the wire sample here and on `main`, compared without ids, times and
    durations.
  - **store**: the live store, copied and checked (section 3, step 3).

  It ends with a summary for the pull request (`summary.md`). `--only <step>,...` runs
  some steps again, and replaces only their lines in the summary. It reads nothing for
  you: what it lists is what to read. The clones
  stay between updates: `<old>`'s is the last update's `<new>`. Delete tags older than
  `<old>`. Start the gate (section 3) once the tests pass: the slow parts overlap.

## 1. Read

Read everything before changing anything. Take notes as you go: they become the
commit messages, `docs/upstream.md`, and the report at the end.

- **The changelogs** of every package pier depends on (`$RUN/changelogs.md`). Breaking
  changes first; they land in patch releases too (1.6.1 had seven in Durable). "Breaking
  Changes" is the authors' label for API changes that need a migration (pi's
  `AGENTS.md`), so it can miss what breaks pier's store: 1.9.0 raised `pi.live`'s version
  under "Changed", which made the update one-way. The script's "Stored versions" line
  lists such entries, and its store step tries the old pier on the store whatever they
  say. Then read "Added" asking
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
  grep -rhn "from \"@earendil-works\|earendil-works/[a-z-]*/dist" src test scripts bench | sort | uniq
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
  The comments carry no version: a workaround in the code is a gap that's still open.
  `$RUN/workarounds.txt` says, for each name the comments give, whether its definition
  changed between the tags: diff each `CHANGED` one, and find each `GONE` one by hand.
  A copy whose original changed needs bringing up to date. The script finds names only
  in the comments' two forms ("as pi's `name`", "`name`; not exported"): a new copy
  says so in one of them.

  Beyond the copies, list where pier catches a key or event ahead of a pi component
  (`tui.addInputListener` in `src/host/tui.ts`) and check the component's own handling
  of it didn't change: pier's listener runs first, so it hides any fix.
- **The files pier loads by path**: pi-coding-agent's theme from its `dist/`, through
  `src/host/pi-dist.ts`, and pi-claude-code's provider from its `src/`, through jiti.
  The compiler checks none of them. `test/pi-dist.test.ts` loads each and checks the
  names pier takes from it, and fails if anything else in `src/` reaches into a
  package; the script runs it. A new by-path import goes in `pi-dist.ts`'s list.
- **pi-claude-code's commits** since the pinned one (`git -C pcc log --oneline <pin>..`)
  and its `ARCHITECTURE.md`. It isn't released; it's a commit pinned as a tarball.
- **Pi Roam** (`apps/roam`), released with the packages under one version. The last
  read's commit is in `docs/upstream.md`. It has no changelog of its own (at 1.12.0) and
  hundreds of commits a week, so read what plugins import, and its docs, not its log:

  ```bash
  cd pi-main
  git diff --stat <last read>..HEAD -- apps/roam/src/api 'apps/roam/plugins/*/contract*.ts'
  git diff --stat <last read>..HEAD -- apps/roam/docs
  # The plugins added and gone; the trailing slash lists the folder's contents, not the folder.
  diff <(git ls-tree --name-only <last read> apps/roam/plugins/ | xargs -n1 basename) <(ls apps/roam/plugins)
  grep -A2 '"engines"' apps/roam/package.json
  grep -n "ERNDL-1632" -r apps/roam/docs
  ```

  `target-api.md` is far too long to read whole: read it by section. Then the plugins
  pier's own lean on: the harness, providers, environments, the coding tools and
  sessions. Look for what changes pier's course, and check by name:
  - **forks and the session tree** (ERNDL-1632), which pier's `/fork` and `/tree` wait for;
  - **a terminal client** of Earendil's, which would replace pier's;
  - **sandboxes, and anything that reads a project's environment** (direnv);
  - **Radius** becoming needed for something that works without it now.
- **The other dependencies**: the script's `deps.txt` lists what's outdated, with each
  one's newest release notes, and Node's releases on the shell's major, security ones
  marked: read the notes for breaking changes and security fixes, and note a security
  release the devenv shell's Node is behind. Then what devenv-nixpkgs offers.

## 2. Change

- **Bump every `@earendil-works/*` package together**, `pi-roam` among them, to the same
  exact version, in `package.json` and `roam/*/package.json`, then `npm install`. Check that there's one copy of each:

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
  ones. Read their release notes for breaking changes and security fixes. Node's major
  follows pi-roam's (`apps/roam/package.json`'s `engines`; p4 until 2026-12-21); its
  release is whichever devenv's nixpkgs has, even a few behind, unless a reason is
  compelling: a release that breaks pier, or a fix to something pier's Node does
  (it serves a local socket and runs no TLS; Claude Code has its own runtime). When
  Node's major changes, it changes in `devenv.nix` (`pkgs.nodejs_<n>`),
  `package.json`'s `engines`, `@types/node` and `AGENTS.md`.
- **devenv**: try `devenv update`, then `devenv shell -- node --version`. If the
  shell fails to build, `git checkout devenv.lock` and update inputs one at a time
  (`devenv update devenv`, `devenv update git-hooks`, `devenv update nixpkgs`), keeping
  the ones that build. devenv-nixpkgs' rolling branch can break a hook's build:
  convco's (libgit2-sys) fails at rolling `958ba64` (2026-11-16), on 2026-11-23,
  2026-11-29 and 2026-12-10; it builds at `b85fb0e` (2026-12-14). A nixpkgs held back
  for that says so in its commit, and the next update tries again. A newer biome can
  rename or move a rule pier's `biome.json` names, which stops lint: `biome migrate`
  shows the change, made by hand (2.6.8 moved `useUnicodeRegex` from nursery to
  style). `devenv update` writes the lock without a final newline, which the
  end-of-file hook adds, failing the first commit: stage it again.
- **Run every check inside the devenv shell**, so it runs on its Node:
  `devenv shell -- bash -c 'npm run check && npm run lint && npm run build && npm test'`.
  Outside it, `node` is the system's, which may be another major. The shell's start
  runs `npm ci`, which fails while `package.json` and the lock disagree: `npm install`
  first.

## 3. Check

In order, cheapest first; stop and fix at the first failure.

1. `npm run check`, `npm run lint`, `npm run build`, `npm test`, in the devenv shell.
2. The benches, offline: the wire sample (the update script's `wire` step, running
   `bench/wire.ts` against `main`'s) and `node --expose-gc bench/transcript.ts` (the client
   with a long transcript). A wire difference the script reports is real, once ids,
   times and durations are left out: read `wire-main.txt` against `wire-new.txt`.

   Compare the bench with `main`'s on the same Node, alternating the two trees and
   running each at least twice: a tree's first run after a build can be a third slower
   (972 against 673 ms on 2026-11-29, 662 against 664 on the third). Record a change
   that holds in `docs/history.md`.
3. **The live store, copied** (the update script's `store` step): an update can make the
   store unreadable by the old pier, so check the new one opens it before it's let near
   the real one. The script:
   - copies the live store with SQLite's `VACUUM INTO`, which reads a live database
     consistently (the system may have no `sqlite3`);
   - starts the new pier's daemon on the copy, lists every conversation, and counts the
     reports in its log (`store-new.log`): every conversation should list, with none.
     Check its count against `pier list --all` on the live daemon (a line per family,
     plus its `+N forks`): a count of 0 once meant the step's parsing had gone stale
     (1.9.0), not an empty store;
   - reads `durable_schema`, and the newest version stored of each kind of document,
     before and after, and says which rose (1.8.0 took the schema from 2 to 3; 1.9.0,
     `pi.live` from 3 to 4);
   - starts the old pier (`main`) on the store the new one wrote, whatever rose. If it
     can't list every conversation, the update is one-way: the script checks the new
     daemon copied the store first, restores the copy as the old pier would (its `pier
     restore`, or by hand before that command existed), and has the old pier list the
     restored store. This tests the way back before it's needed;
   - deletes the copy, which holds every conversation.

   The daemons run with `PI_CLAUDE_CODE_COMMAND=false`, which keeps the copy off real
   Claude: a daemon resumes every run the copy caught mid-way, and an update done in
   pier itself is one (tried 2026-11-29: the run's generation failed at once, "Claude
   Code status check failed", and its bash call was interrupted, in the copy only).
4. **`pier roam`**, `npm run test:roam`, and by hand on a Roam of the new version (`AGENTS.md`,
   "Working on `pier roam`"): the tests sign in as Roam's test server does, not over its
   private socket. That socket and the owner link aren't in `/v1`, so read their changes:
   `git diff v<old> v<new> -- apps/roam/src/local-socket.ts apps/roam/plugins/sign-in`. The
   client and the hosts' Roam go to the new version together.

   **The Roam plugin's gate**, `npm run gate:roam`, on the Node Roam needs, for the same
   changes as the gate below. `PIER_GATE_IDLE_MINUTES=6` adds the idle.

   **The gate**, `npm run gate`, in the devenv shell: required for a pi bump, a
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
  pier now runs, and the commit Roam was read at. Replace what changed rather than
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

- What changed, by package, and what was checked (and what wasn't). The update
  script's `summary.md` is its start; it says what was run, not what was read.
- Every test that was changed or removed, and why.
- What's waiting on Will, such as dotfiles' Node.
- **Whether the update is one-way**: whether the old pier can still read the store the
  new one wrote (step 3): a raised `durable_schema` or document version makes it so. If
  it is, the description says so first. The daemon copies the store before its Durable
  upgrades it, on every host, when systemd starts it there, and `pier restore`, run by
  the older pier, puts the copy back (README, "Going back to an older pier"). So nothing
  needs doing before deploying; the description says how to go back. The update
  script's `store` step checks both on a copy: that the new daemon made its copy, and
  that the old pier opens the store once it's restored (by its `pier restore`, or by
  hand for a pier from before the command).
- **What pier could remove, if Will accepted upstream's behaviour where it differs.**
  For each part of pier that duplicates or works around upstream:
  - what it does;
  - what upstream offers instead, and how that differs, as a person would see it;
  - roughly how much code would go;
  - the risk.

  It's a proposal for Will to decide on, not a change.
- **What the update script could do better**: added once section 6 is done.

## 6. Improve the script

Last, once the update's pull request is open: look back at what the update script
(`scripts/update/run.ts`) did, and at what was done by hand around it. It's meant
to grow with each update, as this doc does, and the place to see what it lacks is
an update just finished. Ask:

- **What was done by hand that the script could have done?** A command typed twice,
  a check whose answer was mechanical, a step of this doc that's still a code block.
  Each is a candidate for a step of its own, or a line in one.
- **Where was the script wrong, or noisy?** A difference it reported that wasn't one
  (1.8.0's wire sample: the session's UUID, then the tool's duration), a change it
  flagged that hadn't happened (whole files compared, where a definition had to be),
  a name it couldn't find. Fix the cause, not the reading: a report that's skimmed
  stops being read.
- **What did it miss?** Something found by reading that a check could have found:
  a changelog entry that mattered, a file pier depends on that it doesn't look at.
- **Is its summary what the pull request needed?** Anything copied in by hand from
  elsewhere belongs in it.
- **Does this doc still match it?** A step the script now takes over comes out of
  the doc, which says what to read in its output instead.

Each change keeps the script's rule: it does the mechanical work and reports, and
reads nothing for you. A change that judges ("this changelog entry doesn't matter")
doesn't belong in it. Check a new check can fail, as a test must
(`docs/principles.md`, section 5): give it the case it should catch, and see it report
it.

What to do with what's found:

- **Small and sure** (a pattern, a message, a false difference): fix it in the update's
  branch, as its own `build:` commit, and add it to the pull request's description.
- **Bigger** (a new step, a new kind of check): list it in the pull request's
  description for Will to decide, with what it would have caught this time.
- **Nothing**: say so in the description. Finding nothing is an answer too.

This doc's own amendments, from the update's other steps, go in the same way.
