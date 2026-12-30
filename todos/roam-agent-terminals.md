# Agents' terminals in Roam, under the environment contract

## Opening prompt

> Read `AGENTS.md`, `docs/principles.md`, `README.md` ("The environment tools run with"
> and "Credentials"), `todos/roam-environment.md` if it's still there, then this spec.
> The environment plugin must be built first: this adds to it. Check whether Roam has
> gained a way to set a terminal's environment since 1.12.0; if so, it may replace the
> design. Then put the open questions to Will, do step 1 of the plan, and tell him what
> it showed before building the rest.

Written 2026-12-29. Not one of the steps in `todos/roam.md`: it waits until Will wants it.
Will, that day, on switching the agents' terminal tools off: *"Okay, we can turn them off
for now, but I'd like a spec to enable them in the future - in a way that inherits our
environment/credential work."*

## What they are, and why they're off

Roam gives agents terminals beside `bash`: shells that stay open, for a dev server, a REPL
or a full-screen program, which the agent types into and reads later (`pi.terminals.tools`:
open, send, read, capture, list, close). A person watches them in the page, and they
outlive a server restart.

They're off because the environment plugin's `bash` doesn't cover them:

- They get **the server's variables**, then the login shell's. Roam's terminals plugin
  sets three variables of its own and offers no way to set others.
- They get **no direnv, no granted credentials and no redaction** from us.
- An agent can **read and type into a person's windows** in the session, and use
  whatever that person unlocked there.

## The design: a machine of our own

A Roam plugin can provide a *machine*: what a session's tools, terminals and git run on.
Mario's Gondolin plugin does it for a VM. Ours is **this computer, under the contract**.
Everything that asks the machine to run something then goes through our code, terminals
included, and Roam's terminal tools and pane work as they are.

- **On the server** (`MachineHosts`): the machine's `terminals.open` gets the folder, and
  passes on to pi-env with the contract's variables, `inheritEnv: false`, and a shell of
  our choice.
- **In the session's worker** (`MachineEnvs`): `env` and `process` for the agents'
  commands and the programs plugins start there.
- **The variables** come from the same function as `bash`'s, given a folder. That's the
  inheriting: base, direnv, settings, identity and grants, worked out in one place.

**What was checked on 2026-12-29** (`roam.evidence.md`, "A terminal's environment"): pi-env
1.12.0 starts a terminal with the variables given and no others. **The shell matters:** the
login shell, the default, read its startup files and came up with 49 variables; `bash
--noprofile --norc` had 8, three of them bash's own. So ours starts without startup
files, as the contract's `bash` runs without them.

**Not checked:** a machine kind of ours in a running Roam.

### What a terminal changes about the contract

`bash` works everything out for each call. A shell that stays open can't:

| | `bash` | A terminal |
|---|---|---|
| Variables | each call's own | those of the moment it opened, in that folder |
| direnv, after `cd` or an edited `.envrc` | followed | not followed, unless the agent opens another |
| A rotated token | the next call has it | the old one until it's closed |
| A grant for one directory | checked for each call | carried along by `cd` |
| Which call used a credential | recorded on the call | recorded once, at `open` |

The proposal follows from it:

- **Credentials aren't given by default.** A terminal gets the base, the project, the
  settings and the identity. A dev server or a REPL rarely needs `GH_TOKEN`, and `bash`
  has it for a push.
- **A credential can name terminals in its own configuration** (`terminals: true`), for
  the directory it's granted to. The SSH agent's socket suits this better than a token:
  the key never enters the shell, and its restrictions hold wherever the shell goes.
- **The prompt says so**, so that an agent whose push fails in a terminal uses `bash`.

### Redaction

A terminal's output reaches three places:

- **The agent**, through `open`, `send`, `read` and `capture`: an `afterTool` hook redacts
  each result, as it does for `read` today. Scripts call these tools, so it has to act on
  the nested calls too: to check.
- **The page:** a person's own view of a token they own. Left alone.
- **pi-env's replay**, 4 MiB kept by the terminal's process: to check that it's never
  written to disk.

A value split by the screen's width, or by a cursor movement, slips past a search for the
whole value. `capture` is the likeliest to do it. Another reason for credentials to be
opt-in here.

### People's windows

On our machine a person's window runs under the contract too, so an agent typing into it
finds nothing more than in its own. For a shell with Will's own environment, he opens one
on "This device" (the pane's "On another machine…"). **An agent can still reach that
one**, so before the tools go on, `send`, `read` and `capture` must be refused for windows
the agents didn't open. `list` tells who opened each, and a `beforeTool` hook can block.

## Ruled out

- **Terminal tools of our own**, beside Roam's: the page's pane wouldn't show them, and
  waiting for output, reading a screen and surviving restarts would be built twice.
- **Rewriting `open`'s command** to start a clean shell: the login shell runs first, with
  the server's variables, and it depends on typing into a prompt.
- **A clean server environment alone:** worth having (`roam.md`, step 1), but it brings
  no direnv or grants, and the startup files add to it.
- **Asking upstream for a setting:** the simplest in the end. Raising anything upstream is
  on hold by Will's decision (`todos/upstream.md`); issue 13484 asks for plugins to open
  terminals, which is near it.

## Plan

1. **A trial:** a machine kind of ours on `testServer`, with fixed variables. A `bash` call,
   an agent's terminal and a person's, and git in the Changes pane: which run under them?
   Does anything insist on "This device"? (Agents' plugin tools do.)
2. The variables from the environment plugin, with direnv for the folder.
3. The hook that keeps agents out of windows they didn't open. Tested by trying each tool.
4. Credentials for terminals, opt-in, with redaction of what the tools return.
5. The switch back: the environment plugin's block lifted, Roam's terminal tools on in
   Settings, sessions starting on our machine.
6. `scripts/environment/`'s keep-out checks, run in a terminal.

If step 1 shows that the machine covers `bash` well, consider whether the environment
plugin's own `bash` is still needed for more than redaction, records and time limits.

## Open questions for Will

1. **Credentials in terminals:** opt-in for each credential, as proposed, or never?
2. **Agents and his windows:** kept out entirely, as proposed, or let in when he says so for
   a window, to have an agent look at something he's running?

## Done when

An agent starts a project's dev server in a terminal, with the project's toolchain from
direnv; `env` there shows the contract's variables alone; it can't read or type into a
window Will opened; and a credential is there only where its configuration says so. Then
`README.md` says what terminals run with, and this file is deleted.
