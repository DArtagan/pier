# Navigating conversations: the evidence

What `navigation.md` rests on: Earendil's direction as read on 2026-12-02, prior art,
how Will's conversations end, and what was measured. Not a spec; deleted with it.

## Earendil's direction (read 2026-12-02, pi `main` at `fad0558`; p4 re-read 2026-12-07 at `00ba0b0`)

What p3 and p4 are now is in `docs/upstream.md`, "Earendil's direction"; this keeps
only what bears on navigation.

- **p4's sessions plugin, as built (2026-12-07):** `plugins/sessions/status.ts`'s
  `markOf` answers `failed`, then `unread` (the `ReadAt` mark below the session's
  `answeredAt`), then `working`, then `idle`. `docs/sessions.md`, "Read marks": a
  mark per person and session, the timestamp of the newest answer seen, rising only;
  "only what shows a session marks it"; a session with no mark is never unread.
  Archive stops a session's work. Names are typed by people ("New session" at first,
  `plugins/coding/new-session.tsx`); p4 has no tool for the model to name a session
  (searched for `rename_session` and the like: none). No terminal client.

As first read on 2026-12-02 (p3 since removed):

- **p3 is frozen; p4 replaces it.** `apps/p4` began on 2026-11-29 as "a verbatim copy
  of p3's base … so the next commits show every change against p3" (commit `614cf8d`).
  Its README: "p4 is the target API (`docs/target-api.md`) built clean beside p3".
  `apps/p4/docs/README.md`: `apps/p3/` is "frozen except where a Chord change migrates
  it". p4 had 522 commits in its first four days; p3 still gets some (the mac and
  Windows shells, backup).
- **No release of Pi Roam.** The 1 December date passed without one: there are no tags
  besides pi's own (`v1.7.0`, 2026-11-27, is the newest), and pi.dev's changelog has
  nothing newer.
- **p4 has no terminal client yet.** `chord-practices.md`: "`terminal` comes with the
  terminal client"; `testing.md` describes the page's tests and says "the terminal
  client does not" have them yet. p4 is a web page first.
- **p4's session rows** (`target-api.md`, section 20, "Session rows: what the rail
  shows"), as designed:
  - A run state per session: `busy` (with what it's doing), `waiting` (for an approval),
    `failed`, `stopped`, `idle`.
  - `unread`: "a top-level conversation's newest answer is past this person's mark for
    it". Marks are per person, per top-level conversation, on every device, and only
    move forward. "A conversation's transcript calls `markRead` with the newest answer it
    actually shows."
  - Its status mark, in priority order: `failed` (red dot), `waiting` (an approval),
    `unread` (blue dot, bold name), `working` (pi's dots), `idle`.
  - `archived` stops sends and resumes in every conversation and stops the worker;
    stored work stays. Restoring is a write to the session's row. The rail shows an
    Archive section, with a count.
  - Pins are "each app's preference, not the sessions plugin's" (decision 167): the
    coding app keeps `pinned: string[]`.
  - Subagents are listed under their session (`agents`, the 20 newest).
  - Every thing, a session included, has a `name`, which people rename.
- **p3's plan, now history** (`apps/p3/docs/slices/15-groupings.md`, 18, 20), the same
  ideas: pins and archive as sets apart from every grouping, so each grouping gets
  "pinned first" and "hide, show or only archived" for free; "sections by state
  (pinned, working, waiting, settled)"; children (subagents, branches) get no row of
  their own, and an open child highlights its listed parent.
- **p2, as built** (`apps/p2/docs/p3-functions/sessions-access.md`,
  `apps/p2/plugins/sessions/`):
  - Titles: automatic from the first user message (line breaks to spaces, 100
    characters); renamed by hand (1 to 120 characters, and a title set by hand is never
    replaced automatically); and by the agent, through a `rename_session` tool, in the
    main conversation only. Its description, from `plugins/sessions/worker.ts`:
    *"Keep the title naming the overall task of the session. Call this whenever that
    overall task changes … Also call it when the current title does not describe the
    task, for example when it is just the start of the first message. Do not rename for
    sub-steps, follow-up questions, fixes or progress within the same task. … a short
    noun or verb phrase of 3 to 8 words …"*
  - Archive (Ctrl+D in its terminal selector, confirmed), restored from the archived
    scope (Ctrl+A); archive stops the worker. Pins (Alt+P).
  - The terminal selector, opened with Ctrl+R: pi's `/resume` selector, with Tab
    switching between this folder and all, fuzzy filtering on title, folder and id,
    sorts (threaded, recent, relevance), and a marker per row (working, failed, else
    unread).
  - Unread marks: the latest root answer against the owner's read mark, set while the
    root conversation is visible.

## Prior art outside Earendil (read 2026-12-02)

- **Claude Code's agent view** (`claude agents`; https://code.claude.com/docs/en/agent-view).
  The closest in shape to pier: a supervisor runs the sessions, and terminals attach and
  detach.
  - States: Working, Needs input, Idle, Completed (the task finished), Failed, Stopped.
    The list is grouped by state: Ready for review and Needs input above Working and
    Completed. "Completed collects finished, failed, and stopped sessions together."
  - A one-line summary per row, written by a Haiku-class model when each turn ends,
    rewritten every few minutes during a long turn: "what the session is doing, what it
    needs, or what it produced".
  - Pull requests a session made are linked on its row, with their check state; an
    open one that needs review moves the session to "Ready for review".
  - Pin (Ctrl+T), rename (Ctrl+R), stop then delete from the list (Ctrl+X twice); a
    deleted session stays resumable from `/resume`.
  - ← on an empty prompt detaches a session and opens the list with it selected; the
    footer counts sessions waiting on you ("← 2 agents") and briefly those just finished.
  - A peek panel shows a session's last output, or the question it's waiting on, and
    takes a reply without attaching.
  - Notifications when a session starts needing input, finishes, or fails.
  - Names: `/rename <name>`, `/rename` with no name (a model names it), `claude -n`;
    accepting a plan names the session after it unless it already has a name.
- **tmux pickers for agents** (all 2026, GitHub):
  - `craftzdog/tmux-claude-session-manager` (379 stars): `prefix u` opens an fzf popup of
    every running agent, read from `claude agents --json`, with working, waiting or idle,
    a live preview of each one's screen, and Enter to jump to its window. Agents that
    need you sort to the top. Bell forwarding highlights the launching window.
  - `ctretyak/tmux-agents-inbox`: a popup grouped as Needs input, Completed, Background,
    Working, Idle, most urgent first, filled by Claude Code hooks writing a state file
    per pane. "Jumps you to the next one with a single key."
  - `cunderw/tmux-claude-session-manager`: a coloured dot on each window's name in the
    status line (yellow working, red needs input, green just finished), from a daemon
    polling `claude agents --json`, and an fzf popup to jump.
  - `fashton28/mux`: an overlay sorted waiting, working, idle, then by how long each has
    been in its state.

  What they share: they jump to the pane where the agent already runs, rather than
  moving it; they sort what needs you first; and a popup over the current pane is the
  picker.

## How Will's conversations end (2026-12-02)

From a copy of the live store, by `captures/navigation/endings.ts` (output beside it
in `endings.txt`; `captures/` is gitignored, and these are in Will's main checkout). There are 33 top-level
conversations, from #1 (2026-11-13) to #33 (this one), and none are forks.

- **Empty: 4.** #4, #7 and #25 have no message at all; #18's first message isn't among
  its newest entries (it was a long run). An empty conversation is noise in every list.
- **Will closed them in words: 9.** The last message says the work is over:
  - #11 "That was perfect, thanks."
  - #16 "Great, thanks. All done then."
  - #19 "This work … is great, thank you."
  - #22 "exit": typed into the conversation, meant for the client.
  - #6 "Sorry about that, now merged."
  - #8 "And tidy up any branches or other things as well, please."
  - #23 "Clean up the worktrees please."
  - #17 "switched"
  - #13 "Anything more left to do this session?"

  The answers to them close too: "Nothing else is waiting on me. Everything is merged and
  cleaned up" (#22); "Glad it helped … nothing else changed" (#11).
- **The answer asks a question, unanswered: 4.** #12 "Want me to draft it?", #27 "Shall I
  rewrite the spec along these lines and start on Phase 1?", #28 "Should I check
  tonight's open tables …?", and #15 "I can check whether they're open …". Two of these
  are days old: Will moved on without answering.
- **Experiments and tests of pier itself: 6.** #1, #2, #3, #5 and #9 ("ls", "sleep for 10
  seconds", "May I please have a markdown link??"). Settled the moment they ended.
- **Ongoing: about 8.** #24 (a re-encode it checks on every 45 minutes), #32 and #33 (now),
  #30 and #31 (projects with their own repositories, that Will returns to), #21 (asked
  for a spec, then quiet), #26 and #29 (diagnoses, ended with a suggestion).
- **Where the work went to a pull request: at least 8** (#6, #8, #14, #17, #19, #20, #22,
  #23) end on a merge, a release, or cleaning up branches and worktrees after one.

So for an automatic end, the strongest signals are: Will's closing words; the work's
pull request merged and its worktree removed; and the answer having no question in it.
Age alone doesn't separate them: #12 (asks, 14 days old) and #16 (done, 9 days old) look
the same by age.

## Measured (2026-12-02, thenixbeast)

- **Switching inside one client costs nothing worth worrying about.**
  `captures/navigation/switch.ts`, a daemon of its own on a copy of the store: `list`
  of all 33 took 20 to 38 ms; an attach, to its view, 1 to 5 ms, for windows of 51
  items. The client's frame after a switch is the transcript bench's (`docs/history.md`,
  "Long transcripts"): 1 to 10 ms. So the time of a switch inside a client is the time
  to choose.
- **tmux 3.8 does what a jump between panes needs** (`captures/navigation/tmux.sh`,
  on a tmux server of its own):
  1. A program's title (OSC 2) becomes `#{pane_title}`, whatever `allow-rename` says,
     and the window's name follows it through `automatic-rename-format '#{pane_title}'`,
     unless the window was named by hand (which turns `automatic-rename` off for it).
     Checked again on 2026-12-07 with the format proposed for dotfiles, which uses the
     title only where `@pier-conversation` is set: the window took pier's title within
     250 ms, followed a change of it, and went back to the command's name once the
     option was unset and the pane printed something (as a shell does on pier's exit);
     with nothing printed, tmux doesn't re-evaluate the name, and it stayed. A window
     without the option is named by tmux's default format, as now.
  2. A bell from a pane in a background window sets `#{window_bell_flag}` (the status
     line shows `!`), and selecting the window clears it. With no client attached, a
     bell flags the current window too.
  3. A pane option set from inside the pane (`tmux set -p -t "$TMUX_PANE"
     @pier-conversation 12`) is readable by `list-panes -a`, so a picker finds the pane
     showing conversation 12.
  4. Finding it and going there (`select-window`, `select-pane`) takes about 3 ms.
  5. `display-popup` needs an attached client. Checked with one attached through
     `script`'s pty: a popup's command found the pane by its option and moved the client
     there with `switch-client`.
- **tmux 3.8 also keeps a pane's OSC 9;4 progress state** as `#{pane_pb_state}`
  (`hidden`, `normal`, `error`, `indeterminate`, `paused`): set `9;4;3` and it reads
  `indeterminate`, `9;4;2;100` and it reads `error`. pi-tui has `setProgress()`, and pi
  sets it while a run goes (`terminal.showTerminalProgress`). pier doesn't call it.
- **pier sets no title.** The panes' titles are fish's (`pier ~/r/reelbarrow`), and their
  windows are named `node`. pi sets `π - <session name> - <dir>` with pi-tui's
  `setTitle`.
- **Focus events reach a pane** when it asks for them (`\e[?1004h`) and tmux has
  `focus-events on`, which Will's config has: selecting its window sent `\e[I`, leaving
  it `\e[O`. So a client can know whether it's being looked at, for read marks.
- **Will's tmux** (2026-12-07): one session, four windows, five pier panes, two
  windows with two panes each (pier beside pier, or beside a shell); the windows are
  named `node` and `fish`. tmux's own options: `monitor-bell on`, `bell-action any`,
  `focus-events on`, `automatic-rename-format` tmux's default. (On 2026-12-02: one
  window, three pier panes.) `prefix w` and `prefix s` are tmux's own `choose-tree`;
  `prefix ;` is `last-pane`. fzf is installed. The desktop is sway, on Alacritty.
- **Haiku is in pi-claude-code's catalogue** (`claude-haiku-4-5-20251001`), so a cheap
  side request for a title or summary is possible through Claude Code. Not tried.
- **pi's own keys:** `app.session.resume` and `app.session.tree` have no default key;
  Ctrl+R is pi's rename in its session selector (`app.session.rename`), and Ctrl+L its
  model selector.

## Keys (checked 2026-12-07)

- **Free in pi's and pi-tui's keybindings** (their `defaultKeys`, pi 1.8.0): Ctrl+^,
  Ctrl+Space, Ctrl+\\, Ctrl+/, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Shift+R, Ctrl+Shift+L,
  Ctrl+Shift+E, F1 to F12, and the Alt keys (ruled out by Will). **Taken:** Ctrl+O
  (expand tools), Ctrl+T (thinking), Ctrl+L, Ctrl+N, Ctrl+P, Ctrl+Q, Ctrl+S, Ctrl+G,
  Ctrl+V, Ctrl+Y, Ctrl+], Ctrl+-, Shift+Tab, and pi-tui's editor keys. pier itself
  binds Escape, Ctrl+C, Ctrl+D and Ctrl+Z beyond pi's.
- **Ctrl+R is free in pier's editor.** pi binds it to `app.session.rename`, which only
  pi's own session selector reads (`session-selector.js`); pier doesn't use that
  selector, and pi-tui's editor binds nothing to it. (On 2026-12-07 this file and the
  spec first said it was taken; that was wrong.) In Will's fish, Ctrl+R is fzf's history
  widget (home-manager's `fzf.enable`); Ctrl+T is fzf's file widget, and fzf-fish's
  are on Ctrl+Alt. p2's terminal client opened its sessions with Ctrl+R.
- **Alacritty's own Ctrl+Shift keys** (`man 5 alacritty-bindings`): C, V (copy,
  paste), F, B (search forward, backward), Space (vi mode). So Ctrl+Shift+B and
  Ctrl+Shift+Space never reach a program.
- **Without extended keys** (legacy bytes, pi-tui's `parseKey`): Ctrl+R (`0x12`),
  Ctrl+Space (`0x00`) and Ctrl+\\ (`0x1c`) are recognised; Ctrl+^ (`0x1e`) isn't
  recognised at all; Ctrl+/ (`0x1f`) reads as Ctrl+-, pi's undo; F-keys and arrows are
  recognised. Ctrl+Tab and Ctrl+Shift keys have no legacy form.
- **Through Will's tmux** (`extended-keys on`, `csi-u`, a pane asking for them):
  Ctrl+R `\e[114;5u`, Ctrl+/ `\e[47;5u`, Ctrl+^ `\e[94;5u`, Ctrl+Space `\e[32;5u`,
  Ctrl+\\ `\e[92;5u`, Ctrl+Tab `\e[9;5u`, Ctrl+Shift+Tab `\e[9;6u`, Ctrl+Shift+R
  `\e[114;6u`, F2 `\eOQ`, F5 `\e[15~`: each recognised by pi-tui under its own name.
- **pi-tui's menu filter** (`fuzzyFilter`): splits the query on spaces and `/`, and
  keeps an item only if every word matches it in order of its letters; best score
  first. No exact, anchored or negated words.
- **Sway's modifier is Super** (`modules/sway/default.nix`, `modifier = "Mod4"`), so
  Alt and Ctrl combinations reach the terminal. tmux's prefix is Ctrl+A; its root table
  binds only mouse keys.

## Options for flipping, weighed (2026-12-02)

What each would be like, and what it costs. Recommendations are in the spec.

**A. Switch inside the pane** (what `/resume` does now). One pane, many conversations.
- A key opens the picker at once (as `/resume` with no argument), and another goes back
  to the conversation before (as `cd -`, or tmux's `last-window`).
- Pros: tmux not needed (SSH, the phone later, any terminal); pier knows all
  conversations, not only open ones; a switch is about 10 ms.
- Cons: the pane's environment goes with it. Today, attaching overwrites the
  conversation's `pier.client-env` with this pane's, so switching a pane in pier's repo
  to a reelbarrow conversation gives reelbarrow's tools the pier pane's environment
  (devenv `PATH` and all). `todos/environment.md` ends that. Also the editor's draft
  goes with the switch, and so does a scroll position.

**B. Jump to the pane already showing it** (the tmux pickers' way). A pane per
conversation; flipping is moving between panes.
- The client sets a pane option (`@pier-conversation`) and a title; a picker lists
  conversations from the daemon, and for each one, the pane showing it if there is one.
  Enter goes to that pane, or opens one (a new window running `pier resume N`), or
  attaches in the current pane.
- Pros: each conversation keeps its own draft, scroll and environment; tmux's bell,
  activity and status line work per conversation; it's what the agent pickers converged
  on.
- Cons: only in tmux (`$TMUX` set); panes pile up; a list that has both "open in a
  pane" and "not open" needs both sources merged; it's host code, replaced in p4.

**C. tmux's own `choose-tree`** (`prefix w`), with pier setting good titles.
- Pier writes `#N title · state` as the pane title (OSC 2); `automatic-rename-format
  '#{pane_title}'` makes it the window name. `prefix w` then lists conversations, with a
  live preview of each pane, at no cost to pier but a title.
- Pros: almost free; useful even if nothing else is built.
- Cons: only open panes; state only as fresh as the title; tmux config in dotfiles.

**D. Status line badges.** Each window's name carries a state mark (● working, ? asks
you, ✓ done), from the title or from `#{pane_pb_state}`, and a bell when a run ends in a
pane not being looked at.
- Pros: Will sees which needs him without opening anything; tmux does the rest; pi
  already emits OSC 9;4.
- Cons: only for open panes; one more thing in dotfiles.

**E. A popup picker** (`prefix` + key → `display-popup -E pier pick`): pier's own picker
over whatever pane is current, the list from the daemon, Enter jumps as in B or attaches
as in A.
- Pros: reachable from any pane, a shell included; the client stays out of it.
- Cons: a second picker beside `/resume`, unless `/resume` is it.

**F. An overview client** (`pier` with no conversation: a list in a pane of its own,
as `claude agents`): rows grouped by state, a peek at the last answer, a reply without
attaching, Enter attaches.
- Pros: the closest to agent view, which is the closest prior art.
- Cons: the most to build; a new screen; p4's rail is this, on the web.

**G. Notifications** outside the terminal (sway's notifications, Pushover later, which
`docs/vision.md` lists): when a run ends or waits and no client is looking.
- Pros: works without looking at tmux; the vision already wants Pushover.
- Cons: the daemon would need to know who's looking (focus events, B's pane options).
