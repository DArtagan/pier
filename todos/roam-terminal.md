# The terminal client, on Roam

## Opening prompt

> Read `AGENTS.md`, `docs/principles.md`, `README.md` ("Use"), `todos/roam.md`, then
> this spec. First check whether Earendil has shipped a terminal client for Roam; if so,
> compare it and put the comparison to Will before building. Otherwise put open questions
> 1 and 2 to him, then build plan steps 1 to 3, on a branch in a worktree, and give them to
> him to work in: that's what the move waits for. The rest follows as he uses it.
> `roam.evidence.md`, "The terminal client", says what was tried.

**Where it stands (2026-12-30):** nothing is built. It waits for nothing: Roam's test server
is enough for the tests, and a Roam of your own for trying it by hand (below), before
dotfiles runs one.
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

**Signing in**, tried on 2026-12-30 against a published 1.12.0 server (`sign-in.mjs`):

1. `pi-roam` prints an owner link, `http://127.0.0.1:<port>/_pi-roam/sign-in/owner/#<one-time
   token>`. It gets it from the server over a private socket, by the command `owner-link`
   (`apps/roam/src/bin.ts`, `ownerLink`). It's good for 10 minutes and one use.
2. `POST` the link's path with `{ "token": "<one-time token>" }`: the answer's `token` is the
   client's own, and stays good. Keep it in a private file.
3. Connect a Chord host to `ws://127.0.0.1:<port>/chord` with the protocol `LINK_PROTOCOL` and
   the header `Authorization: Bearer <token>`. A wrong token is a 401.

Running `pi-roam` for the link also starts a Roam that isn't running, which a client must not
do behind a service's back: check with `pi-roam status` first, or speak to the socket.

**Another host's Roam** is reached through an SSH tunnel to its loopback port, which
needs no HTTPS. That replaces `pier proxy` in `todos/remote.md`.

**Prior art:** `rjshrjndrn/dotfiles` (branch `dev`, `roam/tui`), about 2,700 lines that
show Roam sessions on pi's own screen. Its handling of lost connections and unconfirmed
sends is worth reading. No licence was found, so read it and don't copy.

## What to know before starting

- **Two clients live side by side** until step 5 of `roam.md`: Will still needs pier's own, for
  `/fork` and the agents' SSH key. So the drawing is shared, and what differs between the two
  goes behind an interface that both clients of a conversation answer: `client.ts`'s
  `AttachedConversation` and the requests `tui.ts` makes are its outline.
- **`@earendil-works/pi-roam` is a development dependency**, and pier's Nix package leaves
  those out. The client needs its contracts at run time: either it becomes a dependency
  (the whole of Roam, React and all, in pier's package), or what's needed is bundled, as
  `scripts/roam/bundle.ts` does for the plugin. To be tried in plan step 1; bundling is the
  one to try first.
- **Node:** Roam's server needs 26.15.1; its test server ran on devenv's 26.14.0 for the
  plugin's tests.
- **A model is refused until its provider has listed it** (`AGENTS.md`, "Working on Roam
  plugins"), so a client starting beside a Roam that's just come up may have to wait.
- **What helps, in Will's main checkout, `captures/roam/`** (gitignored; take what you need
  before it goes):
  - `run/app/spike/bridge.ts`: every call pier's client needs, made on Roam. Start here.
  - `run/app/spike/sign-in.mjs`: the above, and listing the sessions.
  - `run/app/`: a published Roam 1.12.0. To try things by hand:
    `node node_modules/@earendil-works/pi-roam/dist/pi-roam.js --dir <a folder> start --port
    18799`, on Node 26.15.1, touches no other Roam.
  - `pi/`: a clone of pi, at `6549fef83`; `eco/rjsh/roam/tui`, the prior art.
  - `roam/claude-code/test/provider.test.ts`, in this repository, has a Roam test server with
    Claude's stand-in, for the client's own tests.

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

The first two come before building; the others hold up nothing, since steps 1 to 3 start
with names alone and Roam's archive.

1. **What's it called?** `pier` has to go on meaning pier's own for now. Proposal: `pier roam`
   (with `new`, `resume`, `list`), which becomes plain `pier` when the daemon retires.
2. **Which session does it open in a directory?** pier continues the newest conversation
   there. In Roam a session also belongs to a project, and one can be started from the page
   in any folder. Proposal: the newest session whose folder is this one, whatever its
   project; and a new one goes in the project whose folder holds this directory, or in none.
3. **`#24`.** Roam names sessions by long ids. Options: numbers of our own, per host, kept
   by a plugin; or names alone, with `/resume` to pick. Proposal: names alone, and
   numbers only if he misses them.
4. **`/done`.** Roam's archive is nearest: it hides a session until it's restored, and a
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
