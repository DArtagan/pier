# The terminal client, on Roam

## Opening prompt

> Read `AGENTS.md`, `docs/principles.md`, `README.md` ("Use"), then this spec. First
> check whether Earendil has shipped a terminal client for Roam; if so, compare it and
> put the comparison to Will before building. Otherwise build plan steps 1 to 3, on a
> branch in a worktree, and give them to him to work in: that's what the move waits for.
> The rest follows as he uses it. `roam.evidence.md`, "The
> terminal client", says what was tried.

Written 2026-12-29. Step 2 of `todos/roam.md`, and the first thing Will wants of the move
(2026-12-30: *"that would let me immediately start using roam as my daily driver"*).

## Why it's small

pier's 0.10.0 client, unmodified, drove a real Roam session on 2026-12-29 through a
136-line bridge that spoke pier's protocol to it and Roam's to the server: streaming,
tool blocks, diffs, the run line, the footer, Esc, leaving mid-run and coming back,
and two panes at once. Roam serves Durable's own conversation view, which is what the
client draws.

**It's a direct client of Roam, not the bridge**, which would keep a daemon and a
protocol of pier's to look after.

## What changes

- **Kept, about 2,750 lines of `src/host/`:** the drawing, the editor, the menus, the
  footer, the tmux title and bell.
- **Rewritten:** `client.ts`, on Roam's `/v1` contracts over its WebSocket.
- **Dropped at step 5 of `roam.md`:** the daemon, the protocol, the store backup.

| pier | Roam |
|---|---|
| a user's message, `pi.user` | `pi.harness.input`, whose text starts with a `<sender …/>` block to leave out |
| conversation ids, one store | every session has a store of its own, and its conversation is always number 1: key by session |
| `submit`, Esc, `/compact` | `AgentConversation`'s `submit`, `abort`, `compact` |
| `/earlier`, gaps | `entries`, at most 100 a page |
| Alt+Up | `withdraw`, and `returned` and `take` for what a Stop withdrew |
| `/model`, `/thinking` | the agent thing's `setModel`; the models from `SessionModels` |
| `/resume`, its states | the sessions' summaries: `run`, `answeredAt`, and the read mark `pi.sessions.read-at` |
| `/name` | the workspace's name. In Roam the first message names a session; whether the model may rename it is to check |
| `pier` in a directory | sessions by their location's folder |
| `/fork`, `/tree` | left out by Will's decision until upstream builds them. pier's own stay until the daemon goes |

Not looked into: how Roam shows a task Durable can't run (pier's "blocked").

**Signing in.** Roam's owner signs in by a one-time link, exchanged for a token; the
`pi-roam` command gets a link over a private socket that only the user can open. The
client can do the same and keep its token in a private file.

**Another host's Roam** is reached through an SSH tunnel to its loopback port, which
needs no HTTPS. That replaces `pier proxy` in `todos/remote.md`.

**Prior art:** `rjshrjndrn/dotfiles` (branch `dev`, `roam/tui`), about 2,700 lines that
show Roam sessions on pi's own screen. Its handling of lost connections and unconfirmed
sends is worth reading. No licence was found, so read it and don't copy.

## Plan

To work in:

1. A client library on `/v1`: sign in, list, attach, send, stop, reconnect. Tested on
   `testServer`.
2. pier's client on it, for one session: the first half of the table.
3. What a day needs: `/new` and starting in a directory, `/resume`, `/model`,
   `/thinking`, `/name`, and the working state in `/resume`.

Then, as he uses it:

4. Waiting marks, the title and the bell.
5. Another host, through SSH.

## Open questions for Will

Neither holds up steps 1 to 3, which start with names alone and Roam's archive.

1. **`#24`.** Roam names sessions by long ids. Options: numbers of our own, per host, kept
   by a plugin; or names alone, with `/resume` to pick. Proposal: names alone, and
   numbers only if he misses them.
2. **`/done`.** Roam's archive is nearest: it hides a session until it's restored, and a
   message can't be sent to it before that. pier's done conversations stay listed and
   come back when written to. Proposal: a mark of our own, as a small plugin, if archiving
   turns out to be in the way.

## Risks

- **The API is young.** Contracts carry versions, and a client built for another
  version is refused, so the client's Roam packages are pinned to the server's version
  and the two are updated together.
- **Earendil means to ship one:** asked for a TUI on Hacker News on 2026-12-21, Armin
  answered "There will be!". Keep ours thin, and give it up when theirs is good enough.

## Done when

Will opens it in a tmux pane where he opened `pier`, and works in it for a day without
going back. Then `README.md` describes it, and this file is deleted.
