# Changes to raise upstream, once pier has settled

## Opening prompt

> Read `docs/principles.md` (section 3, "Upstream first, and current"), then
> `todos/upstream.md`. Will has decided to raise one or more of the changes below.
> For the one he names, re-check its gap against the newest pi and pi-claude-code
> (the gap may have closed), then draft the issue: the problem, a concrete example
> from pier, and the smallest change. Show Will the draft. Nothing is filed until he
> says so, and filing is his to do or to OK each time.

Written 2026-11-24. **On hold, by Will's decision** (2026-11-24): *"I presently have no
interest in raising outward-facing upstream changes. ... note them ... as future
opportunities for me to tackle once pier has stabilized more."* Nothing here is to be
raised until he picks it up.

Each is a gap pier works around today. An upstream change would take the workaround
away with no change in what a person sees. Each workaround's comment in the code names
its gap, so `docs/updating.md` re-checks them on every update; when one closes
upstream, pier drops the workaround and the entry here goes.

## The changes

### Durable: release provider resources when a conversation idles

- **The gap.** pi-claude-code keeps a warm Claude Code process per conversation until
  pi-ai's `cleanupSessionResources(sessionId)` names it. pi does that when a session
  ends. Durable does it only for every session at `harness.close()` (since 1.6.0,
  #11961), so a daemon that stays up holds one process for every conversation used
  since it started. pi-claude-code's own 5-minute limit (`CLAUDE_PROCESS_MAX_AGE_MS`)
  didn't hold: one kept a gate host alive 40 minutes past it (`docs/history.md`).
- **pier's workaround.** `src/host/daemon.ts` watches `pi.live` and releases a
  conversation's session five minutes after its run ends (`releaseAfterMs`), about 30
  lines. Tested in `test/daemon.test.ts`, "provider resources".
- **The change.** Durable releasing a conversation's provider session after it has
  been idle a while. It already tracks idleness for `settings.contextRetentionMs`
  (ten minutes by default, for a conversation's cached context), so a setting beside
  it, or the same one, would fit.
- **Where.** `packages/durable` belongs to Mario (p3's `docs/process.md`).

### pi: a models refresh that's cut short says so

Found 2026-12-31, from tests that failed now and then in CI (pi 1.12.0).

- **The gap.** Of two refreshes of a provider's models, pi ends the earlier one (pi-ai's
  `Models.refresh`), and its result has neither `aborted` nor an error. And
  `ModelRuntime.registerNativeProvider()` starts one that nothing can wait for. So a refresh
  asked for just after can end without having asked, and look like one that worked.
- **pier's workaround.** `refreshClaudeCodeModels` (`src/layer/claude-code.ts`) counts the
  provider's answers, and asks again when there's none.
- **The change.** A result that says a refresh was superseded, or a registration that can be
  waited for.
- **Where.** `earendil-works/pi`, `packages/ai` and `packages/coding-agent`.

### pi: export the theme controller and theme

- **The gap.** pi's default "system" theme takes tool blocks' backgrounds from the
  terminal's own colors, which `InteractiveThemeController` asks the terminal for
  (OSC 10, 11 and 4); it also follows light and dark switches. Neither it nor the
  `theme` instance is exported from `@earendil-works/pi-coding-agent`.
- **pier's workaround.** `src/host/theme.ts` and `src/host/colors.ts` import both
  from pi's `dist/` by path, about 95 lines. A pi release that moves those files
  breaks the client's colors at run time, not at compile time.
- **The change.** Export `InteractiveThemeController` (or `setTerminalColors`) and
  `theme` from the package's entry, beside `initTheme`, which is already exported.
- **Related, smaller.** Also not exported, and rebuilt by pier: `formatTokens`,
  `getModelSearchText` and `getModelSearchPenalty`, `WorkingStatusIndicator`, the app
  keymap (`KEYBINDINGS`), `createInteractiveTui`, `createChatViewport`, and
  `renderProjectContext`, which pier copies so its prompt carries AGENTS.md files in
  pi's own format, as p4 does (`src/layer/prompt.ts`). One request could list them all.

### pi-claude-code: a working directory per request

- **The gap.** pi-claude-code starts Claude Code in `process.cwd()`, and Claude Code
  tells the model that's its working directory. In a daemon serving conversations in
  many directories, that's the daemon's, and Claude noticed it didn't match the
  conversation's (`docs/history.md`). Nothing in a pi-ai request carries a directory.
- **pier's workaround.** `src/layer/claude-code-directories.ts`, for the daemon and the Roam
  plugin: an extension records each conversation's directory by its provider session id, and the provider
  runs each request inside an `AsyncLocalStorage` scope, where `process.cwd()` answers it:
  patched in the daemon, a process global, and replaced as the plugin is bundled. About 60
  lines.
- **The change.** A provider option, or a request option, for the directory Claude
  Code runs in: a `cwd` in pi-claude-code's options, or a resolver from the session
  id.
- **Where.** `earendil-works/pi-claude-code`, which has had no commits since
  2026-11-05.

### pi-claude-code: a recorded environment block that goes stale

Found 2026-11-24 (`todos/environment.evidence.md`, "How Claude Code's environment block
is made, and kept"; `captures/cwd/`).

- **The gap.** pi-claude-code records Claude Code's environment and date messages on a
  conversation's first request and replays them for the rest of the conversation, to
  keep the prompt cache warm. It records them afresh only when the model changes. So the
  model is told the first day's date for as long as the conversation lasts (in Will's
  store, 498 of 1,746 answers were given under a stale date; one conversation ran a
  week on its first day's), and after a change of directory, the old directory.
- **pier's workaround** (decided by Will, 2026-11-24; not built yet). pier adds Claude
  Code's own `# Environment update` wording as a note when the directory or the day
  changes (about 30 to 100 tokens, cache kept). The block itself stays stale. A tested
  alternative, kept in reserve, strips the recording when the directory differs, at the
  cost of one full cache write (`captures/cwd/act.ts`, `refresh`); it depends on
  pi-claude-code's private replay format.
- **The change.** Either drop the recording when the `cwd` differs, as already done when
  the model differs; or, cheaper, insert Claude Code's own `# Environment update`
  message (directory, date) where the change happened, keeping the recorded prefix.
- **Where.** `earendil-works/pi-claude-code`, with the working-directory gap above.

### pi-claude-code: ends that nobody waits for

Found 2026-12-29 and 2026-12-30, building pier's and Roam's use of it at `53f46bb`.

- **The gaps.** Three, all in how it follows a process's end:
  - A request whose Claude Code can't start never ends, as in a directory that's gone (a
    removed worktree): the spawn's error is kept, and nothing reads it while the request
    waits for output. Every time, not by chance.
  - Its model discovery listens for Claude Code's exit only once the output has ended. An
    exit that came first is never heard, and the discovery waits for good (4 of 160, run 16
    at a time).
  - Its cleanup for a session starts closing Claude Code and doesn't wait
    (`registerSessionResourceCleanup`, `void closeClaudeProcesses(…)`). A host that ends just
    after leaves a folder in `/tmp` with the system prompt in it, one for each time.
- **The workarounds.** A request whose directory is gone ends with an error, as the directory
  is asked for (`src/layer/claude-code-directories.ts`); a start that fails
  otherwise still waits. A deadline around the
  discovery (`refreshClaudeCodeModels`;
  `roam/claude-code/server.ts`), and in the Roam plugin a temporary folder of its own, which
  it removes (`runtime.ts`). pier's daemon has only the first two.
- **The change.** Fail the request on the spawn's error; listen for the exit from the start; and a `closeClaudeProcesses()` that the
  package exports, for a host to wait on.
- **Where.** `earendil-works/pi-claude-code`.

### Pi Roam: what its configuration and API don't reach

Found 2026-12-30, at 1.12.0 (`todos/roam.md`, `todos/roam-agent-terminals.md`).

- **The gaps.**
  - `pi.json` can set and lock the coding tools' switches, and refuses the same for the sets
    of agent tools served by `serveToolSwitches`, which declares no `policy`. So the
    agents' terminal tools can't be off by configuration.
  - Nothing can set the environment a terminal, or the built-in `bash`, starts with.
- **The workarounds.** A switch turned by hand on each host; a `bash` of our own, and later a
  machine kind of our own.
- **The change.** `serveToolSwitches` taking values and a lock, as the coding tools do; and a
  registry through which a plugin gives a folder's variables.
- **Where.** `apps/roam`, `plugins/harness` and `plugins/environments`.

### Durable: say what a store needs before opening it

Found 2026-12-10, in the update to 1.9.0 (`docs/history.md`).

- **The gap.** A Durable release can make a store unreadable to the release before it
  two ways: by raising its SQLite schema, which `CURRENT_SQLITE_SCHEMA_VERSION` and
  the `durable_schema` table tell, or by raising a document's version (1.9.0 took
  `pi.live` from 3 to 4), which nothing public tells before the store is opened. Each
  document migrates as it's next written, and the older Durable then throws on reading
  one ("has newer version 4 than 3"). 1.9.0's changelog files it under "Changed".
- **pier's workaround.** `src/host/store-backup.ts` reads the newest stored version of
  each kind of document straight from Durable's `documents` and `document_revisions`
  tables, which aren't part of its API, and compares them with the definitions it
  knows (`CURRENT_DOCUMENTS`: Durable's exported ones and pier's own), so the daemon
  copies the store before an upgrade and refuses a store a newer pier wrote. About 70
  lines. `test/store-backup.test.ts` reads a store Durable made, and checks that pier
  knows every document definition Durable exports; a release that renames the tables,
  or adds a document Durable doesn't export, would get past it.
- **The change.** A read-only check in Durable, before a store is opened or migrated:
  given a registry, whether this code can read the store, and what it would upgrade
  (schema, document kinds and versions, task versions). A changelog heading for
  changes to stored data would help a host too, whatever the API.
- **Where.** `packages/durable`.

### pi-tui: the editor's history and menu, without private members

- **The gap.** pier reaches three private members of pi-tui's `Editor`: it clears
  `history` when the client switches conversations (the editor can only add to it),
  calls `tryTriggerAutocomplete()` to open a command's argument menu, and sets the
  highlighted row of `autocompleteList` so the resume dialogue opens on the previous
  conversation (the menu picks a row only for a typed prefix,
  `getBestAutocompleteMatchIndex`).
- **pier's workaround.** `fillHistory` in `src/host/tui.ts`, and `openArguments` and
  `highlightRow` in `src/host/commands.ts`, the first two kept by Will's decision
  (`docs/history.md`), the third by `todos/navigation.md`. A pi-tui release that renames
  any of them would break it without a type error; a test in `test/commands.test.ts`
  fails if it does (checked by renaming each).
- **The change.** A public `setHistory(entries)` (or `clearHistory()`) on the editor,
  a public way to open the menu, as typing does, and a way to say which row it opens on
  (an initial index with the provider's suggestions, or `setSelectedIndex` on the
  editor).
