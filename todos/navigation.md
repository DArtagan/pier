# Navigating conversations: what's ongoing, choosing one, flipping between them

## Opening prompt

> **Ready to build.** One choice stays open until the work is done: which of the two
> keys that open the dialogue stays ("Open questions"); both are built. Read
> `AGENTS.md`, `docs/principles.md`, then this spec, and build "Plan" in order, on a
> branch in a worktree, each step with tests that fail without it. The tmux change in
> dotfiles is made (below); pier's side of it is step 5. Open `navigation.evidence.md`
> only to re-examine a conclusion. Before building, re-read p4's `docs/sessions.md`
> ("Read marks") and `plugins/sessions/status.ts` on pi's `main`: the shape to stay
> close to.

Written 2026-12-02, revised 2026-12-07. Will's opening: *"There's a new need gradually
cropping up: the usability of navigating pier conversations. * what conversations are
on-going, and which have reached an effective end point * choosing between
conversations in the resume dialogue * quickly flipping between running pier
conversations"*.

## Where things stand

**Built on the branch `navigation`** (worktree `.worktrees/navigation`, 2026-12-07),
steps 1 to 6, not yet merged. The document is `ConversationMarksDoc` in
`src/layer/conversation.ts`, with the two tools and `stateOf`; the client's side is in
`src/host/attention.ts` (focus, title, bell, tmux) and `src/host/commands.ts`
(`arrange`, `ResumeKeys`, `highlightRow`). Protocol 7: requests `read`, `done`, `name`,
an event `marks` (Durable's view holds only its own documents), and `attach` returns the
title. What stays true is in the README ("What's ongoing", "Names", "In tmux",
`/resume`). Two choices made in building, not in the plan: a done mark isn't cleared
when a message comes; it's read as undone (`standingDone`), so no crash can leave it
standing; and the client's `←` is the arrow itself, not pi-tui's other cursor-left key,
Ctrl+B.

Checked by hand on 2026-12-07, with real Claude, in a tmux server of its own with the
dotfiles format and a daemon of its own (`captures/navigation/hand.sh`): Claude named
its conversation and marked it done when told "that's all, thanks"; the window read
`#1 Re-encode the Robin Hood discs ✓`, then `●` while running and `◆` after, with
tmux's bell flag set while another window had focus, and selecting it cleared `◆`;
`/name`, `/done`, and a message undoing it, showed in the window's name; Ctrl+R over a
draft opened on the previous conversation, Esc gave the draft back; ← on an empty
editor opened it, Enter went back; on `/quit` the window fell back to `fish`. `list` of
a copy of the store's 30 conversations: 25 ms (was 20 to 38). **Not yet checked:** in
Will's own tmux, and his choice of key.

Before, pier 0.8.0 (`main` at `784f887`, pi 1.8.0):

- A conversation's state is `working`, `blocked` or nothing (`activity()`,
  `src/host/commands.ts`). Idle looks the same whether it's finished, waiting on Will,
  or abandoned.
- Its title is its first user message, cut to 80 characters. There's no name.
- `/resume` lists up to 50, those in this directory first, newest first; `pier list` the
  same, a line each. Empty conversations are left out (#28), and `/new` reuses one.
  Forks are listed as conversations of their own.
- Switching is `/resume <n>` in the pane. pier sets no terminal title: tmux shows
  fish's `pier ~/r/pier`, and windows are named `node`.
- Ctrl+Z suspends the client to the shell (#27).

In dotfiles, the tmux change is made: `cb40464` on `main`, applied with
`nh os switch .` on thenixbeast, and set in the running tmux server by hand, since tmux
doesn't reread its config ("tmux, in dotfiles").

## Upstream (read 2026-12-07, pi `main` at `00ba0b0`)

p3 was removed on 2026-12-04; **p4** replaces it (`docs/upstream.md`, "Earendil's
direction"). Its sessions plugin has built what this spec is about:

- **A status mark per session** (`plugins/sessions/status.ts`, `markOf`): `failed`,
  then `unread`, then `working`, then `idle`.
- **Read marks** (`docs/sessions.md`, "Read marks"): `ReadAt`, per person and session,
  the time of the newest answer they've seen. It only rises; "only what shows a session
  marks it"; a session with no mark is never unread.
- **Archive** stops a session's work, and is restored by hand; children (subagents) are
  listed under their session, not beside it.
- **Names:** every session has one, typed by a person ("New session" at first). p4 has
  **no** tool for the model to name a session; p2 had one (`rename_session`).
- **No terminal client.**

pier follows the shape, never the API (`docs/principles.md`, section 2): the state in
Durable documents, the model's tools in `src/layer/` with a `replay` setting.

## Decided

Will, 2026-12-02:

- **`/done`:** *"`/done` seems like a good method, if nothing else. Undoing that state
  would be not just resuming an old conversation, but also sending an new message in
  that conversation."* Attaching to a done conversation leaves it done; sending a
  message in it makes it ongoing again.
- **`waiting`:** *"also good."*
- **The resume dialogue grouped by state:** *"good."*

Will, 2026-12-07:

- **Forks collapsed under their parent:** *"the p3/p4 approach that you've identified
  sounds good."*
- **End points:** *"Let's go with `/done` and the "model marks it done" tool"*.
- **tmux:** *"yes to titles, state, and the bell for tmux."* And on the dotfiles line:
  *"Go ahead with this one tmux change."*
- **The dialogue:** *"Yes to reworking the resume dialogue so it's grouped by state."*
- **Empty conversations:** *"I've resolved the empty conversations question in another
  PR that's been merged to main."* (#28.)
- **How he works:** *"I do both one pane per conversation and flipping between
  conversations in the same pane. tmux is my preferred method of watching multiple
  things happening at the same time - and often I use it for context switching too. But
  for a conversation that has a long-running tool call - I may just detach from that
  conversation and use the pane for a different one."*
- **No jump to a pane, no popup:** *"No pop-up then. I'm not interested in building
  additional tmux machinery at the moment. I feel no need to go to the pane that
  already has the conversation open. It's perfectly fine to me to have the same
  conversation open in multiple panes."*
- **The naming tool:** *"Give the `model` a tool to let it set the name, to be used
  whenever the work of the conversation changes. (I'm not sure if "task" is a term
  currently in our codebase or in p4's. If not, I would suggest "purpose" as a
  descriptor instead. Though "the work" is perfectly sufficient too.) Essentially yes,
  I want the functionality you outlined in 'What "the task" means for naming.' And yes
  to your rule about using `/name` to set the name manually."* "Task" is taken: it's
  Durable's word for a unit of durable work (`defineTask`), pier's for blocked tasks,
  and p4's docs use it 26 times (checked 2026-12-07). So the tool and the docs say
  "the work".
- **The dialogue opens on the previous conversation, and filters as you type:** *"In
  either case, I think having the previous conversation be highlighted when the dialogue
  opens is correct. I like the idea of typing causing filtering - no reason to add
  advanced search syntax yet."* What else was offered is under "Held off".

## States

Each conversation is in exactly one, the first that applies:

| State | When | In the dialogue | In tmux |
|---|---|---|---|
| blocked | as today | `⚠` | `⚠` |
| working | a run is going | pi's dots | `●` |
| waiting | idle, and its newest answer is newer than its read mark | `◆`, bold | `◆` |
| done | marked done (`/done` or the model's tool), and nothing sent since | `✓`, dimmed, folded | `✓` |
| ongoing | otherwise | none | none |

- **The read mark** is p4's `ReadAt`: per conversation, the newest answer's timestamp a
  client has shown, rising only. A client marks while its pane has focus (focus events,
  `\e[?1004h`, which reach a pane in Will's tmux: evidence, "Measured") and the
  conversation is scrolled to its end; a client without focus events marks on showing.
  With no mark, a conversation isn't waiting (as p4), so existing conversations start
  quiet. The same conversation open in two panes is read by whichever has focus.
- **Done** is a document per conversation (below), with who marked it (`will`, or
  `model` with its reason) and the entry it was marked at. A user message after that
  entry undoes it, as Will decided; nothing else does.

## The model marks it done

A layer tool, `conversation_done`, in `src/layer/`, with `replay: "safe"` (marking twice
is the same as once). Its argument: a one-line `reason`. Its description, proposed:

> Mark this conversation done: the work it was for is finished and nothing is left for
> the user to answer or decide. Call it when the user closes the work ("thanks, that's
> all", "merged", "clean up the worktree" once that's done), or when your answer
> finishes the work and asks nothing. Don't call it when your answer ends in a
> question, offers a next step, or leaves anything running or waiting. It only files
> the conversation away: the user can still come back to it, and a new message reopens
> it.

From the store, 9 of 33 conversations end in Will's closing words; those are what it's
for (evidence, "How Will's conversations end"). The client shows the reason in the
transcript, dimmed (`✓ done: PR #23 merged and the worktree removed`), and in the
dialogue's done fold. Will's `/done` takes no reason.

## Names

- **The work** is what the conversation is for, in words a person would use to find it
  again: "Re-encode the Robin Hood discs", "Plan Tuesday's date night", "Environment
  contract for pier". Not the step in hand ("fix the failing test"), and not the first
  message's words ("Please begin work on the `extras` todo project.").
- **The model names it when the work changes:** it keeps the name through fixes,
  follow-ups and steps, and renames when Will turns the conversation to a different
  piece of work. p2's example: *"Migrate pi-mobile to the monorepo" stays while you fix
  its build and push it; it becomes "Fix the terminal on Android" when the user turns to
  the terminal.* In Will's store, #21 began as "the `handbrake-preset` project" and,
  after its pull request merged, turned to finding the discs ripped before that preset
  and writing a spec for re-encoding them: renamed. #24 began as "the
  `preset-reencode.md` todo project" and is still re-encoding (now the Robin Hood
  discs): not renamed, though it detoured once to write another spec, which a model
  could take either way. Its first name comes in its first turn, unless the first
  message already says plainly what the work is.
- **The tool:** `conversation_name` in `src/layer/`, `replay: "safe"`, taking `name`
  (3 to 8 words, at most 80 characters). Its description, after p2's `rename_session`,
  in "the work"'s words: name the conversation after the work it's for; call it when
  the conversation has no name and its first message doesn't say plainly what the work
  is, and whenever the work becomes a different piece of work; never for steps within
  the same work; a short noun or verb phrase, no quotes, no trailing period.
- **`/name <text>`** sets it by hand. A name set by hand is never changed by the model:
  the tool answers that Will named it, and changes nothing. `/name` with nothing after
  it clears Will's name, so the model may name it again.
- **Shown** in the dialogue, `pier list`, the footer and the pane's title, in place of
  the first message; a conversation with no name shows its first message, as now.
- **Cost:** the tool is called in a normal turn: a few tokens, no extra request.

## Plan

Each step stands on its own:

1. **The document.** `pier.conversation` per conversation, version 1: `name`, `nameBy`
   (`will` | `model`), `done` (`{ by, reason?, at: EntryId }`), `readAt` (ms). A new
   kind, so no migration (`docs/principles.md`, section 6). The daemon's `list()` reads
   it, and works out the state.
2. **States, `/done` and `/name`.** The daemon undoes done when a user message lands
   after `done.at`. The client marks reads. `pier list` and the footer show the state
   and the name.
3. **The layer tools,** `conversation_done` and `conversation_name`, with tests on a
   faux model, then a run by hand with real Claude. The gate needn't change: it doesn't
   test tools of pier's.
4. **The dialogue.** `/resume`, and the keys (step 6), list every conversation
   at once, grouped by state: waiting, then working and blocked, then ongoing, then done
   (dimmed), each newest first, with no fold and no second view: typing filters all of
   them, every word required, as pi-tui's menu already does. Forks under their parent,
   with a count; `/tree` picks among them. Each row: the mark, `#N`, the name (or the
   first message), and its directory when it isn't this one. It opens with **the
   conversation this pane showed before highlighted**, so the key then Enter goes back;
   with none before (a fresh client), the first row. pi-tui's menu has no way to say
   which row opens highlighted (`getBestAutocompleteMatchIndex` picks one only for a
   typed prefix), so pier sets it on the editor's private `autocompleteList`, as
   `asPicker` already reaches its private `tryTriggerAutocomplete`: one place, said to
   be a workaround. It's a third private member beside the two `todos/upstream.md`'s
   pi-tui item lists, so that item, and its test in `test/commands.test.ts`, take it in
   too. Nor has the menu group
   headings: rows are ordered by group, and each carries its mark; a heading row would
   be selectable, so there's none.
5. **tmux, from pier.** The client sets its terminal's title to `#N name` with the
   state's mark (pi-tui's `setTitle`), and rings the bell when a run ends, or blocks,
   while its pane has no focus. Inside tmux only (`$TMUX` set), it also sets its pane's
   option `@pier-conversation` to the number, and unsets it on exit: dotfiles' window
   names read it (below), and it's the whole of pier's tmux machinery. Titles and the
   bell are plain terminal sequences, which any terminal reads.
6. **The keys** that open the dialogue, both of them (Will, 2026-12-07, below):
   - **Ctrl+R**, with or without a draft. A draft is put aside when the dialogue opens
     and given back if it closes without a pick (Esc, or Ctrl+R again); on a pick, it
     stays with the pane's editor, as a draft does across `/resume` now.
   - **← on an empty editor.** With a draft, ← moves the cursor as now. No second press
     is asked for after the editor is cleared; if that proves a nuisance in use, it's
     added then.

   The help line (`/help`) and the README name both. When Will has chosen, the other is
   removed, with its lines in both.

## tmux, in dotfiles

Made on 2026-12-07 (dotfiles `cb40464`), in `home.nix`'s
`programs.tmux.extraConfig`:

```tmux
# Name a window after the pier conversation in it: pier sets its pane's title
# ("#24 Re-encode the Robin Hood discs ◆") and the pane option @pier-conversation.
# Other windows keep tmux's default name: the command, [tmux] in copy mode
set -g automatic-rename-format '#{?#{@pier-conversation},#{pane_title},#{?pane_in_mode,[tmux],#{pane_current_command}}#{?pane_dead,[dead],}}'
```

- **Effect, once step 5 is built:** windows running pier read `#24 Re-encode the Robin
  Hood discs ◆` instead of `node`, in the status line and in `prefix w`. Until then,
  nothing changes: no pane sets the option, so every window is named as before. A
  window named by hand keeps its name.
- **Already in his config, so not changed:** the bell (`monitor-bell on`, `bell-action
  any`; the status line marks the window `!`), and focus events (`focusEvents = true`).
- **Checked:** on a tmux server of its own, the format names a window after pier's title
  within a quarter of a second, follows title changes, and falls back to the command
  once pier exits and the shell prints its prompt (evidence, "Measured"). The built
  config loaded in a fresh tmux server; the running server was given the same value
  with `tmux set -g`.
- **A window with two panes** is named after its active pane.

## Open questions

1. **Which key opens the dialogue: Ctrl+R or ← on an empty editor.** Will,
   2026-12-07: *"I'm between Ctrl+R and left-arrow on an empty editor."* Then: *"Let's
   do both for now, and I'll aim to choose one by the time this spec project is
   completed."* So both are built (step 6), and the choice is part of "Done when".
   Both work in any terminal, and are free in pi, pier, sway and Alacritty (evidence,
   "Keys"). What tells them apart, for the choice:

   | | Ctrl+R | ← on an empty editor |
   |---|---|---|
   | A draft in the editor | Works, but the dialogue lives in the editor (it's pi-tui's menu on `/resume `), so the draft has to be put aside and given back when the dialogue closes without a pick | Does nothing: ← moves the cursor in the draft, as now. The draft is never at risk, and there's nothing to stash |
   | Muscle memory | In Will's shell, Ctrl+R is fzf's history search; in pier it would be conversations. Past messages stay on Up, as now | Claude Code's agent view uses the same key for the same thing |
   | Mistakes | Hard to hit by accident | Pressed right after clearing the editor, meant as a cursor move; Claude Code asks for a second press then. pier could ask the same, or not |
   | Leaving it | Esc, or Ctrl+R again | Esc; → could close it too |

   Keeping only ← would also remove the code that puts a draft aside.

2. **Code mode, for these two tools** (raised 2026-12-07, building; not decided). They
   are pier's first tools of its own, and `docs/principles.md` (section 2) says code
   mode "is decided when the first of Will's tools lands". They're built as direct
   tools, offered to the model in every request, as the spec described them; behind
   code mode the model would have to find them with `api()` (Durable 1.9.0) before naming a
   conversation in its first turn. Will to decide.

## Held off (Will, 2026-12-07)

*"Hold off on fish completions, a preview, a second Ctrl+R (all conversations should be
immediately accessible from the main dialogue, just well grouped), or movement keys."*
And on filtering: *"no reason to add advanced search syntax yet."* So none of: fzf's
search syntax (`'exact`, `^start`, `!not`); a preview of the highlighted conversation;
a key inside the dialogue that switches between this directory and all; Ctrl+N, Ctrl+P,
Ctrl+J and Ctrl+K in the list; `pier resume <Tab>` completions for fish. Not chosen
either: a key or command of its own for back (`/resume -`, Ctrl+^), since the dialogue
opening on the previous conversation does that job.

## Rejected, and why

- **Inferring done in pier's code from Will's words:** brittle; the model reads them
  better.
- **Done by age:** age doesn't tell done from forgotten (evidence: #12 and #16).
- **Going to the pane already showing a conversation, and a tmux popup** (Will,
  2026-12-07: no more tmux machinery; the same conversation open in several panes is
  fine). So no "open elsewhere" mark in the dialogue either.
- **An overview client, like `claude agents`:** the most to build, for what p4's rail
  is.
- **A side request (Haiku) for names or summaries:** the tool names it in the run, for
  nothing extra.
- **State kept in daemon memory:** pier's state goes in Durable documents
  (`docs/principles.md`, section 2).
- **"Task" as the word for what a conversation is for:** taken by Durable and pier
  (Will, 2026-12-07).
- **Alt keys** (Will, 2026-12-07: *"I'd like to steer clear of `Alt`"*).
- **Ctrl+Shift+B and Ctrl+Shift+Space:** Alacritty's own (search backward, vi mode).
- **`/cd -` for back:** `/cd` is `todos/environment.md`'s command for changing a
  conversation's directory.

## Wrong turns

- **Reading the live store directly.** Opening it with a second Harness would contend
  with the daemon; attaching through the daemon overwrites each conversation's pane
  environment. The experiments read copies under `captures/navigation/`.
- **p3's docs as the plan.** p3 is gone; p4's `docs/sessions.md` and its sessions
  plugin are the design to follow.
- **`automatic-rename-format` without the `@pier-conversation` test.** `#{pane_title}`
  alone names every window after its title, so shells' windows become fish's
  `~/r/pier`.
- **Expecting `nh os switch` to reach the running tmux.** tmux reads its config at
  start; a change reaches the running server only by `tmux source-file` or `set`.

## Done when

- `/resume` and `pier list` show states, names and forks under their parents; `/done`
  and `/name` work; a sent message undoes done.
- A test shows a conversation shown in a focused client isn't waiting, and one never
  shown is; another that the model's `conversation_done` marks it, and a user message
  undoes it; another that `conversation_name` changes nothing after `/name`. Each fails
  with its fix disabled.
- Titles, window names and the bell checked by hand in Will's tmux, with real Claude.
- Ctrl+R and ← on an empty editor each open the dialogue on the previous conversation,
  in Will's tmux, and Enter goes back to it; Ctrl+R gives a draft back when the dialogue
  closes without a pick. Will has chosen one of them, and the other is removed.
- What stays true is in `README.md` and `docs/`; this spec and its evidence are deleted.
