# pier's conversations, into Roam

## Opening prompt

> Read `AGENTS.md`, `docs/principles.md`, then this spec. The import was tried on a copy
> of Will's store (`roam.evidence.md`, "The conversations"). Put the open questions to
> him, build the plan, and run it on a copy of the store into a throwaway Pi first.
> Only ever read pier's live store, and never print a conversation's text.

Written 2026-12-29. Step 3 of `todos/roam.md`, before the environment plugin (Will,
2026-12-30). Will, on 2026-12-29: *"I would like to port my
conversations from pier to pi-roam, if possible."*

## It works

Both are Durable, and an entry of one can be appended to the other through its public
API. On 2026-12-29 a copy of thenixbeast's store went into a throwaway Roam: 88 of 92
conversations (the other 4 were empty), 37,211 entries, 352 MB, in 28 s, with none
failing. Asked in four of the imported conversations, Claude quoted each one's first
message.

## How

- **Read** a copy (`VACUUM INTO`) with Durable's Harness, opened and never resumed, so
  that no run the copy caught goes on.
- **Write** with a small plugin on each session's worker, which only the server may call:
  it appends entries in batches of up to 512 KB, turning old entry ids into new ones.
- **What changes on the way:**
  - `pi.user` becomes Roam's `pi.harness.input`, with its author and sender block;
  - `pi.system` entries are left out: Roam writes its own prompt;
  - a compaction's reference to its first entry is renumbered.
- **What a session gets:** pier's name, else its first message; its folder; its model.
  Times are in the messages, and stay.

## To settle while building

- **Forks.** Each becomes a whole session with its shared history, as in the trial. Name
  the parent in the fork's name, since Roam shows no link.
- **A conversation caught mid-run** ends in a tool call with no result. Import once pier's
  daemon is stopped, and check how such an end behaves on the next message.
- **Tools that don't exist in Roam** (`conversation_done`, `conversation_name`): their
  past calls should draw as plain calls. Not looked at in the page.
- **The first turn costs a full cache write**, since the prompt and session are new: for
  a long conversation, up to its whole context. Only for those Will goes back to.
- **Whether a conversation answered by one provider replays through another** (thinking
  signatures): the trial's four were asked on Haiku, not on the model that wrote them.
- **Search and lists:** 88 sessions at once, all "new". Whether they show as unread, and
  in what order, wants a look: ordered by import, not by last use, they'd be hard to
  find.
- **Running it twice** must not import twice: keep which conversations were imported.

## Open questions for Will

1. **All of them, or those not done?** Proposal: all, with pier's done ones archived.
2. **One project per directory** in Roam, so sessions sit under their repository?
   Proposal: yes, with worktrees under their repository's.
3. **What about those still going on in pier** after the import, for `/fork` or the agents'
   SSH key? Their copies in Roam would fall behind. Proposal: import once, when the Roam
   client is good enough to work in, and let a later run bring in only conversations
   started in pier since.

## Done when

Every conversation of pier's with anything in it is in Roam under its name and folder,
the counts match, and Will has gone on with one. The steamdeck's store has its own run.
Then the importer is deleted with this file: it's used once per host.
