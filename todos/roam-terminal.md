# The terminal client, on Roam

## Opening prompt

> Read `AGENTS.md`, `docs/principles.md`, `README.md` ("On Pi Roam"), `todos/roam.md`, then
> this spec. The client is built and Will is working in it, or about to: ask what got in
> his way and take that first, then what's left below. Check first whether Earendil has
> shipped a terminal client for Roam; if so, compare it and put the comparison to Will.

Step 2 of `todos/roam.md`, and the first thing Will wants of the move (2026-12-30: *"that
would let me immediately start using roam as my daily driver"*).

**Where it stands (2026-12-30):** `pier roam` does what a day needs: a session, `/new`,
`/resume` with its states, `/model`, `/thinking`, `/name`, `/done`, `/compact`, the title and
the bell. It was tried by hand in tmux with real Claude (Haiku, Sonnet), on a published Roam
1.12.0: tools and diffs, Esc, two panes, a server restart and a killed worker in mid-run.
Will hasn't worked in it yet, and Roam's service on his hosts (`roam.md`, step 1) has to run
first. Earendil had no terminal client for Roam: none in 1.12.0, nor on pi's `main` at
`6549fef83`.

## Decided

Will, 2026-12-30, to both of Claude's proposals: *"Both suggestions sound good, proceed."*

- **It's `pier roam`** (with `new`, `resume`, `list`) until he works in Roam; then plain `pier`
  is the Roam client.
- **In a directory it opens the newest session of that very directory,** whatever its project.
  A new one goes in the project whose folder is the nearest at or above it, else in none
  (Global); no project is made by itself.

`/fork` and `/tree` are left out until upstream builds them (Will, 2026-12-29).

## How it's built

`src/layer/roam/` is the client library, on Roam's `/v1`; `src/host/roam.ts` puts it behind the
client that draws pier's daemon too (`src/host/connection.ts`). When the daemon goes
(`roam.md`, step 5), the requests of `protocol.ts` stay as that interface's, without the
socket, and `client.ts` keeps `AttachedConversation`.

- **A new session is a draft** until its first message, as on Roam's page. pier's rule of
  taking an empty conversation again isn't needed.
- **Roam isn't in pier's package:** the build bundles what the client takes of it
  (`scripts/roam/bundle-api.ts`), 0.5 MB.
- **Nothing is cached but the models.** The folder isn't in Roam's list of sessions, so each
  one's agent is asked: 30 ms for 90 sessions, and no worker starts.

## What's left

1. **What Will finds** in a day's work.
2. **Another host, through SSH.** A tunnel to its loopback port, without HTTPS, in place of
   `pier proxy` (`remote.md`). Roam answers 403 to a caller by any address but its own, so
   through another local port the client says Roam's (`RoamClient.connect`'s `own`). The
   sign-in link comes from the private socket, so it's asked for on that host.
3. **`pier` itself**, once he works in it.

## Differences from pier, for Will to judge

- **A name he gives can be changed by the agent**, with Roam's session tool; in pier the
  model couldn't. The first message doesn't replace it.
- **`/done` archives:** the session leaves the list and takes no message until it's restored on
  Roam's page. It's refused while a run goes, which archiving would stop. If it's in the
  way: a mark of our own, as a small plugin.
- **No numbers.** If he misses them: numbers per host, kept by a plugin.
- **A question or an approval of Roam's** can only be answered on its page. The client says so,
  and `/resume` shows the session as waiting (◆). Not tried with a real one.
- **Nothing shows as blocked:** Roam doesn't say when Durable can't run a task. Such a session
  stays "working", and Esc gives the task up.
- **`/model` leaves out a provider that's another plugin's** than Claude Code's: holding one
  takes its own code.

## Risks

- **The API is young.** A client built for another version is refused, so its Roam packages are
  the server's version, and the two are updated together. How a refusal looks wasn't
  tried: the client gives the server 20 s to answer.
- **Signing in isn't in `/v1`:** the private socket and the owner link are Roam's own, all in
  `src/layer/roam/sign-in.ts`.
- **Earendil means to ship one:** asked for a TUI on Hacker News on 2026-12-21, Armin
  answered "There will be!". Keep ours thin, and give it up when theirs is good enough.

**Prior art:** `rjshrjndrn/dotfiles` (branch `dev`, `roam/tui`) shows Roam sessions on pi's own
screen. No licence was found, so read it and don't copy.

## Done when

Will opens it in a tmux pane where he opened `pier`, and works in it for a day without
going back. Then what's left goes to `roam-later.md`, and this file is deleted.
