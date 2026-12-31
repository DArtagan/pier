# Roam: noted for later

## Opening prompt

> Read `todos/roam.md`, then this list. Nothing here holds up the move. Ask Will which
> of these has got in his way, and take that one: check it's still true of the Roam and
> pi-claude-code pier runs, then plan it, in a spec of its own if it's more than an
> afternoon's reading. Take an entry out when it's done, or when upstream has done it.

Started 2026-12-30, while building the Claude Code plugin. An entry says what's missing, what
it costs Will, and what's known. It isn't a plan.

## The Claude Code plugin (`roam/claude-code/`)

- **Its Settings page says nothing of its own.** The plugin knows the plan, and why Claude
  Code can't be asked (logged out, not found, no answer), and only its state holds them.
  When Claude stops working, the page shows at most "sign in again". Needs a `web.tsx`.
- **The plan's limits aren't on Roam's page.** They're on each answer, and the terminal client
  will show them. The page would need the same small part.
- **Fixes that Daniel Griesser made in his copy of pi-claude-code** and says should go to the
  original (`HazAT/ultimate`, `plugins/claude-code/cli/README.md`). The one to know about: when
  Claude Code's history doesn't line up with Pi's, pi-claude-code fails the turn, and may
  fail every later one of that conversation. Not seen in pier. If it happens, look there.
- **A session on another machine** (an SSH host) has Claude told the home directory of the
  Roam server's machine. Not tried with one.

## Roam

- **A run stops when its session's process crashes and nobody has it open.** It goes on when
  somebody opens it. pier's daemon went on by itself. Seen once, by killing the process
  (`roam.evidence.md`, "Crashes"). It matters for long runs left alone.
- **Schedules and notifications,** which `docs/vision.md` says to look for as plugins. Mario
  has `badlogic/pi-roam-automation`; for the phone there are several, one of them with
  Pushover (`rcarmo/pi-roam-plugins`, `notify`). None was read closely.
- **Will's own tools** (Todoist, Calendar, ketch, mini-nas). Their skills work in Roam as
  they do in pier, through `bash`. Tools of their own are a choice for later, and the first
  one decides on code mode (`docs/upstream.md`).

## The terminal client (`pier roam`)

- **Approvals and questions can't be answered in it** (Will, 2026-12-30: *"let's add this to the
  roam-later list"*). When Roam waits for a person, the client says so once, with the page's
  address, and `/resume` shows the session as waiting (◆). Neither was tried with a real one.
  Answering would take drawing Roam's requests in the terminal: `SessionRequests` and
  `Request` in `/v1` list and hold them (read by name only).
- **Its sign-in is called "A browser"** in Roam's list of sign-ins. Roam names one from the
  request's `User-Agent`, by the browsers and systems it knows (`browser-label.ts`, 1.12.0), as
  it makes it, and offers nothing to rename it after. So a plugin couldn't add a name to
  pier's sign-in, only make another in its place. Left as it is (Will, 2026-12-30: *"If it
  could be something that strictly augments but doesn't duplicate: that would be interesting.
  Otherwise I'm okay with keeping this status quo"*). What would do: Roam taking a name from
  the client, or letting one be renamed.
- **A blocked task looks like work.** When Durable can't run a task (its plugin was removed, or a
  newer Roam started it), pier says so and why; here the session just stays "working". Roam's page
  shows it: Session Info, Tasks. That comes from the Debug plugin's own object, which isn't in
  `/v1`. A small plugin of ours could serve it, as Debug does (`observeTaskGraph`, on
  `/v1/worker/harness`), and the client already draws blocked tasks for the daemon. Better: Roam's
  session summary says it, which would be a request upstream. Claude's proposal: neither,
  until a session has been stuck this way.

## Upkeep

- **`scripts/update/` doesn't know Roam.** It clones pi's `main`, but compares nothing in
  `apps/roam`; `docs/updating.md` has the commands to run by hand. The next pi update is the
  time to add them.
- **Two gates** run much the same turns, `npm run gate` and `npm run gate:roam`. The first
  goes with pier's daemon. What only it checks by then (forks, `kill -9` of the whole host)
  is to be looked over before it's deleted.
- **devenv's Node** (26.14.0) is older than Roam needs, so `gate:roam` runs on nixpkgs' by
  path. When devenv-nixpkgs has 26.15.1 or newer, it can run in the shell.
