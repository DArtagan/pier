# The environment contract: what a conversation's tools run with

## Opening prompt

> Read `AGENTS.md` and `docs/principles.md`, then this spec. Build the plan's steps in
> order, on a branch in a worktree, each step its own commit or pull request, with
> tests that fail without it. Everything the plan needs was decided by Will on
> 2026-11-24 (below). Where a step needs a choice this doesn't settle, ask him rather
> than guess, and record his answer here, verbatim and dated. Open
> `environment.evidence.md` only to re-examine a conclusion; re-run its checks before
> relying on a number (`scripts/environment/`, and `captures/cwd/` in Will's main
> checkout). When steps 1 to
> 4 are built, refresh `todos/remote.md` from them, then delete this spec and its
> evidence.

Written 2026-11-24. Will asked for it that day: *"Passing through the pane's whole
environment might not be the best plan after all. … A good place to start might be by
explicitly defining what the parts of an "environment" are (e.g. working directory,
environment variables, etc.). That will form a formal interface contract, and anything
not in that contract should be isolated away/disallowed. After doing that, we can
determine how each component in the interface contract is provided."*

It's its own spec, not part of `todos/remote.md`, because it changes local panes as much
as remote ones. Remote pier waits on it: a remote pane's environment is meaningless on
the far host. Will: *"I'm going to start by first implementing the environment work,
and then using that to refresh the remote.md spec - before beginning work on it."*

## Where things stand

Steps 1 and 2 are built (branch `environment`, PR #23, not yet merged): the YAML config,
and the contract's variables for every bash call. What they are is in `README.md`
("Configuration", "The environment tools run with") and `docs/history.md` ("The
environment contract"). Dotfiles writes the config (`85c0ba0`, on its `main`).

The first two credentials are built too (2026-11-30, same branch), so that conversations
can push to GitHub and SSH to vulcanus's hosts and mini-nas before PR #23 merges (Will,
2026-11-29): `README.md`, "Credentials"; `src/layer/credentials.ts`.

Will's review of 2026-12-18 (18 threads, each answered) changed, on the same branch: the
configuration aligned with upstream's (variables say only where; `PIER_MODEL`,
`PIER_THINKING`, `PIER_SKILLS` gone, `PIER_MAX_TURNS` now `tools.maxTurns`; YAML read as
JSON, its schema published); the login shell read as p4's `pi.shell-env` reads it; a
long output's spill file redacted; a test for a machine without direnv. His decisions
are under "Decided".

Dotfiles' side is in a worktree of its own, `~/dotfiles/.worktrees/pier-credentials`
(branch `pier-credentials`, at dotfiles' `main`, `e14d2e6`), uncommitted:
`modules/pi/pier-secrets.nix` (new, the sops-nix secrets, imported on thenixbeast only
in `flake.nix`) and `modules/pi/pier.nix` (the `credentials` in `config.yaml`, and the
service's `GIT_CONFIG_GLOBAL` and `PIER_SKILLS` gone, which a pier release with this
work no longer reads). It lands with the bump to that release. Step 3 below (`sops
modules/pi/secrets.yaml`) is run there. thenixbeast won't build until
`modules/pi/secrets.yaml` exists. **Waiting on:** Will's steps below ("Setting up the
agents' credentials"), a run with real credentials, and a day of daily use before step
3.

The contract was checked by running on thenixbeast on 2026-11-24, outside any terminal,
through Durable's own `NodeExecutionEnv`: git, nix, locale and UTF-8 work; a pane's
variables, the SSH agent and the display stay out; and the keep-out checks fail when run
as pier is today. The steamdeck (as `willy`) wasn't checked; it was offline.

## Decided

Will, 2026-11-24, verbatim:

- **Panes stop passing their environment:** *"Yes, panes should stop passing their
  whole environment."* For local panes too.
- **An allowlist:** *"Allowlist is a good principle."*
- **The contract and its groups:** *"This seems like a fairly cogent definition. I think
  these parts may be able to group themselves together some"*, and on the four groups
  below, *"Yes."*
- **Base variables:** *"Login shell sounds good as a base."*
- **A project's `.env`:** *"if a session is pointed at a project, and that project
  contains a .env with sensitive values, then that session is allowed to see those
  sensitive values. What matters more then is designing a good "Credentials" system such
  that a project's sensitive values previously stored in the `.env` file can be later
  migrated"* (`todos/credentials.md`).
- **Telling the model:** *"we should perhaps make a skill or somesuch so the model isn't
  suprised that its environment contains sensitive values"*, and on the proposal (a
  prompt section, a skill, and redaction), *"Sure, let's follow your proposal."*
- **The configuration:** *"let's go with a daemon-owned YAML config with schema
  checking."* And on the line between the service and the daemon: *"Ideally we build
  something that is portable to non-Nix systems."*
- **Changing directory:** *"we need a `/cd` command. A tool to do the same could be very
  useful, but we may not want to grant it to every conversation - as it could let a
  model/conversation change its own directory and effectively work-around the
  environment constraints we've set up."*
- **`/cd`'s note:** *"Let's go with a for now, upstream fixes noted in that todo spec,
  and the option of workaround b if in the future we find it necessary to correct the
  block."*
- **Credentials:** *"I like your tiers. We can defer which specific machines & users
  when it comes to implementatiton."* *"Yes to a `GitHub` token made for agents."* The
  rest is `todos/credentials.md`.

Will, 2026-11-25, verbatim, on step 2's open questions:

- **Dotfiles writes the config:** asked whether Claude may change `modules/pi/pier.nix`
  to write `config.yaml`, *"Please do."*
- **A tool call before the project's environment is ready:** on waiting for direnv up
  to a limit, then running without the project's variables, *"Yes, go with your
  proposal - make the limit configurable."*
- **`PIER_CONVERSATION`:** *"host#number is a good convention, go with that."* So
  `thenixbeast#3`.

Will, 2026-11-29, verbatim, after the credentials spec's related art was read against
this one:

- **The session bus:** on dropping `XDG_RUNTIME_DIR` from the base, through which D-Bus
  clients find the session bus and the keyring's Secret Service, *"Yes, let's try
  dropping XDG_RUNTIME_DIR & D-Bus"*.
- **GitHub and SSH before this merges:** *"Before this PR merges, we need to find a
  solution that allows: a.) pushing to GitHub and b.) SSHing to other machines (e.g.
  vulcanus.forge.local). We should prefer implementing something that is a proper
  solution over implementing a throw-away measure. And it should be done within the
  context of what we know about the long-term direction of this project's design."*
- **On Claude's proposal** (named credentials in the config, values only by file
  reference, delivered per call; the agents' GitHub token as a variable and git
  credential, tier 1, standing; an agents' SSH key in an agent of the daemon's,
  restricted to its hosts, tier 2, granted per project): *"Yes - that all works as a
  start."* The credentials principles stand as a start too.
- **GitHub:** *"fine-grained personal token"*.
- **SSH:** *"Yes, vulcanus (and its associates) and mini-nas to start."*
- **Who does what:** Claude writes instructions for minting the token and where to put
  it, and for restricting the key on the remote hosts; makes dotfiles' changes on
  `main`, uncommitted.

Will, 2026-12-18, verbatim, reviewing PR #23:

- **Upstream first:** *"If there are requests I'm making that are at odds with upstream,
  please raise them to me - I may prefer keeping the differences minimal (save in some
  exceptions)"*.
- **No configuration framework:** *"We'll keep our configuration framework aligned with
  upstream."* Upstream (pi's `settings.json`, p4's `pi.json`) reads its files with code
  of its own and Earendil's schemas, with no configuration library; so does pier.
- **Keys:** *"camelCase it is then."* As upstream's (`keepRecentTokens`,
  `updateChecks`).
- **YAML stays:** *"Let's keep with yaml. Can we keep our YAML json schema compa so it's
  written simply for human ease, but converted and validated to JSON for upstream
  compatibility?"*
- **Secrets:** *"let's keep with our secrets for now but note that finding in
  todos/credentials.md"* (p4's `pi.secrets`: an agent never gets a stored value).

Will, 2026-12-21, verbatim, on worktrees' `.envrc`, which direnv allows by path so that
each new worktree's is blocked (*"I do not care to grant this permission manually in the
terminal"*): of Claude's three options (whitelist the repositories, whitelist each
`.worktrees`, or pier allows a worktree's `.envrc` when the repository already allows the
same file), *"Please build your option c."* Built: `README.md`, "A worktree's `.envrc`".

## The contract

An environment is where and how a conversation's tools run. Every part has one source,
decided by the conversation and pier's configuration, never by the pane that attached
last. Four groups, each a question:

| Group | Part | What the contract says |
|---|---|---|
| **Place**: where do tools run? | machine and user | the pier that owns the conversation |
| | working directory | the conversation's `cwd` (`pi.agent`), an absolute path that must exist; changed only through pier (`/cd`) |
| | reach (files, network, processes) | everything the user can reach, until isolation is built. Named so it has a place to go |
| **Variables**: what's in the process's environment? | base | the user's login shell, read once, filtered to a fixed list |
| | project | direnv's export in the working directory, `.env` included |
| | agent settings | pier's config: `GIT_CONFIG_GLOBAL`, `PAGER=cat`, `GIT_PAGER=cat`, … |
| | the call's identity | `PIER=1`, `PIER_CONVERSATION` |
| **Credentials**: as whom can a tool act elsewhere? | tokens, SSH, root | none by default; each granted by name, in tiers (`todos/credentials.md`) |
| **Execution**: how does a call run? | shell | bash, non-login, non-interactive |
| | limits | a call's timeout (none by default today) |
| | stdin, terminal | none: stdin closed, no TTY |

The base list: `HOME USER LOGNAME SHELL PATH LANG LC_* TZ TZDIR TMPDIR LOCALE_ARCHIVE
NIX_PATH NIX_PROFILES NIX_USER_PROFILE_DIR TERMINFO_DIRS XDG_DATA_DIRS XDG_CONFIG_DIRS`,
and `TERM=dumb`; a name the login shell doesn't set is left out. Not `XDG_RUNTIME_DIR`
(Will, 2026-11-29): it leads D-Bus clients to the session bus.

Everything else is kept from tools: the pane's terminal (`TMUX`, `ALACRITTY_*`), the
desktop (`DISPLAY`, `WAYLAND_DISPLAY`, `SWAYSOCK`, D-Bus), the shell's state, anything
exported by hand, the client's machine, and any credential not granted. Kept from means
the command starts with only the contract's variables: an allowlist, never a denylist.

**Variables aren't a boundary.** A tool runs as Will. It can read `~/.ssh`, reach the
keyring's agent (`/run/user/1001/gcr/ssh`) and the tmux server by their paths, and read
a pane's environment from `/proc`. Checked: with the key unlocked, a tool authenticated
to GitHub as Will through the agent's path, with no variable set. Leaving variables out
stops accidental use; only isolation stops a deliberate one.

## How each part is provided

- **Base:** the login shell from `getent passwd`, by absolute path (an empty environment
  has no `PATH` to find it with), run as `<shell> -lc 'env -0'` from `{ HOME, USER }`,
  once at the daemon's start, then filtered. Works without Nix.
- **Project:** `direnv export json` in the working directory, given the *whole* login
  environment, not the filtered base: direnv reports a difference against what it's
  given, and given the filtered base it re-adds the desktop's variables. Cached per
  directory, refreshed when a file in `DIRENV_WATCHES` changes, evaluated in the
  background: a first evaluation took 3.5 s for pier and 25.7 s for vulcanus-proxmox,
  then 0.13 s. Only an allowed `.envrc` runs. A project whose environment isn't ready,
  or isn't allowed, is said so in the prompt.
- **Agent settings and identity:** the config's `tools.variables`, plus `PIER=1` and
  `PIER_CONVERSATION`.
- **Delivery:** bash's `prepare` hook (`createBashTool({ prepare })`, in place of
  `CodingTools`' bash) sets each call's `env` to the contract's variables, with
  `inheritEnv: false`. **Not** `NodeExecutionEnv`'s `shellEnv`: `inheritEnv: false`
  drops it too, leaving a command with no `PATH` (checked; Durable 1.6.0, `env/node.ts`,
  `getShellEnv`). `read`, `write` and `edit` take no environment.
- **The configuration:** `$XDG_CONFIG_HOME/pier/config.yaml` (or `$PIER_CONFIG`), owned
  by the daemon, read at start, checked against a `pi-schema` schema; `PIER_*` variables
  override it. The service manager only supervises (start, restart, control-group kill).
  Nix writes the file on Will's hosts (`pkgs.formats.yaml`); elsewhere it's written by
  hand.

## Plan

Claude's ordering. Each step leaves pier working.

1. **The YAML config.** Built (`src/host/config.ts`).
2. **The contract's variables for every tool call.** Built (`src/layer/environment.ts`:
   `ToolEnvironment`, whose `variables()` step 3's redaction can read the project's
   from, and `ProjectEnvironments`). The keep-out test fails with `inheritEnv: true`
   (checked); `contract-check.mjs` passed every check in pier, vulcanus-proxmox and
   dotfiles on 2026-11-25. Not yet used for a day. Removing `pier.client-env` is the one
   replacement of a frozen document kind Will allowed (`docs/principles.md`, section 6,
   2026-12-06): nothing is carried across, since the contract doesn't want the panes'
   environments, so the test is that a store written before, with `pier.client-env`
   documents, opens and runs tools with the contract's variables only. Don't reuse the
   kind's name for something else.
3. **Telling the model about secrets.** A prompt section, present when a project's
   variables include its `.env`'s, naming them (never values) and pointing to a skill;
   the skill, offered with pier's own, with the guidance: check a variable is set with
   `[ -n "$NAME" ]`, never print it; no `set -x` or verbose flags on commands that carry
   secrets; never `cat` a `.env` or a decrypted file; never write a secret into a
   tracked file, commit, pull request or issue; say so if one is printed. And an
   `afterTool` hook replacing their values in tool results with `[redacted: NAME]`,
   tested with a faux tool that prints one. Layer code.
4. **`/cd`, and a new day.** `/cd <dir>` is a protocol request: check the directory
   exists on the daemon's machine, `configure({ cwd })`, and add Claude Code's own
   wording to the conversation: `# Environment update` / `Primary working directory:
   <new> (was <old>)`. On a conversation's first request of a day, when the date
   pi-claude-code recorded is earlier, add `# Environment update` / `The date has
   changed. Today's date is now <date>.` Offline tests for both; a check with
   `captures/cwd/act.ts` costs Opus turns, so ask Will first. No `cd` tool for the
   model (Will: not for every conversation).
5. **Credentials.** The agents' GitHub token and SSH key are built (above). The rest
   (`/grant` in a conversation, tier 3, a sandbox) carries on in `todos/credentials.md`.

Step 3 now also covers the credentials' values: their redaction is built, from bash's
stream and every tool's result. What step 3 adds is a project's `.env` names, and the
skill.

## Setting up the agents' credentials

Will's steps, written 2026-11-30. Until they're done, conversations can't push or SSH:
panes no longer pass `SSH_AUTH_SOCK`.

**1. The GitHub token** (fine-grained, Will 2026-11-29). On github.com: Settings →
Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.

- Name `pier agents, thenixbeast`. An expiry of your choosing (90 days is a sensible
  start), with a reminder: rotating is only a new value in sops and a switch, no restart.
- Resource owner `DArtagan`. Repository access: **Only select repositories**, the ones
  agents work in: pier, dotfiles, vulcanus-proxmox, mini-nas, and any others you pick.
- Repository permissions: **Contents: Read and write** (push), **Pull requests: Read and
  write** (`gh pr create`, `gh pr edit`), **Actions: Read-only** (`gh run view`, for CI
  logs); Metadata: Read-only comes with them. Leave **Workflows** off: then a push that
  changes `.github/workflows/` is refused, so an agent can't change what CI runs with
  the repository's secrets. Issues only if you want agents to file them. No account
  permissions.
- Not checked: whether `gh pr checks` needs more than these (it reads check runs).

**2. The SSH key**, made for agents, never used by you:

```bash
d=$(mktemp -d) && ssh-keygen -t ed25519 -N '' -C pier-agents@thenixbeast -f "$d/key"
cat "$d/key.pub"    # for the hosts, step 4
```

No passphrase: the daemon has no one to type it, and sops keeps it encrypted at rest;
on the host it's `/run/secrets/pier/ssh_key`, mode 0400, yours alone.

**3. Both into sops,** in a new file under dotfiles' existing creation rule for
`modules/*/secrets.yaml`:

```bash
cd ~/dotfiles/.worktrees/pier-credentials && sops modules/pi/secrets.yaml
```

```yaml
pier:
  github_token: github_pat_…
  ssh_key: |
    -----BEGIN OPENSSH PRIVATE KEY-----
    …
    -----END OPENSSH PRIVATE KEY-----
```

Then `shred -u "$d/key" && rm -r "$d"` (keep the `.pub` text for step 4), `git add
modules/pi/secrets.yaml` (the flake sees only files git knows), and switch.

**4. The key on the hosts.** Each line is `<options> ssh-ed25519 AAAA…
pier-agents@thenixbeast`, in root's `authorized_keys`. `restrict` turns off port, agent
and X11 forwarding and the pty (agents have no terminal); `from=` is the address each
host sees thenixbeast come from, checked 2026-11-30 over SSH (`$SSH_CLIENT`):

| Host | Sees thenixbeast as | Options | Managed by |
|---|---|---|---|
| vulcanus.forge.local | 100.64.0.2, its tailnet address | `restrict,port-forwarding,permitopen="192.168.0.103:22",permitopen="192.168.0.107:22",from="100.64.0.2,fd7a:115c:a1e0::2"` | Ansible (`proxmox`); no task for root's keys yet |
| 192.168.0.103 (wireguard), .105 (fileserver), .107 (pbs-primary) | 192.168.0.111, vulcanus, through its subnet route or as the jump host | `restrict,from="192.168.0.111"` | Ansible (`wireguard`, `fileserver`, `pbs_primary`) |
| 192.168.0.108 (restic-repository), .109 (PBS's container) | 192.168.0.111, presumably (not checked) | `restrict,from="192.168.0.111"` | NixOS, colmena: `nixos/hosts/restic-repository/default.nix`, `nixos/modules/pbs.nix`, `users.users.root.openssh.authorizedKeys.keys` |
| mini-nas.forge.local | 100.64.0.2; 192.168.1.10 if reached on the LAN | `restrict,from="100.64.0.2,fd7a:115c:a1e0::2,192.168.1.10"` | `~/repositories/mini-nas/configuration.nix`, `users.users.root.openssh.authorizedKeys.keys` |

- **vulcanus keeps forwarding, to two ports only:** Ansible reaches .107 (and pier's
  agents .103) with `-J root@vulcanus.forge.local`, which is a forwarded connection
  through vulcanus. `permitopen` allows those, and nothing else on the LAN. Checked
  2026-11-30 against throwaway sshds on loopback: a jump through a `restrict` key fails;
  with `port-forwarding,permitopen=` it reaches the permitted target and no other; a
  command on a `restrict` key runs.
- **`from="192.168.0.111"` is weaker than it looks:** every tailnet device the policy
  lets through vulcanus's subnet route arrives as .111 (it SNATs). It still stops a copy
  of the key used from anywhere else.
- For the Ansible hosts, one task in a play over those groups, in the style of
  `ansible/sanoid.yaml`'s:

  ```yaml
  - ansible.posix.authorized_key:
      user: root
      key: "ssh-ed25519 AAAA… pier-agents@thenixbeast"
      key_options: 'restrict,from="192.168.0.111"'   # vulcanus's own, from the table
  ```

- After each host: from a granted directory, `ssh -o BatchMode=yes root@<host> true` in a
  conversation should pass, and from elsewhere fail.

**5. Run it.** The installed pier (0.7.0) reads none of this: until PR #23 is merged and
released, run the branch's daemon to try it, `systemctl --user stop pier`, then `node
src/host/cli.ts daemon` in `.worktrees/environment` (a pane's environment no longer
reaches tools, so this tests the contract too). Its log should say `credential github:
ready` and `credential infrastructure: ready`, and name any destination left out for want
of a known host key. Then in a conversation in pier: `git push` on a branch; in
vulcanus-proxmox: `ssh root@vulcanus.forge.local true`.

**Left readable, by reach:** your `gh` login (`~/.config/gh/hosts.yml`, a `repo`-scoped
token), your own key, and the keyring by path. `GH_TOKEN` wins over `hosts.yml` in `gh`,
so nothing uses them by accident; only isolation stops a deliberate use.

## p3, as built since (read 2026-11-29)

p3's environments plugin now builds slice 8 for one machine (`environment.evidence.md`,
"p3's environments, as built"). It agrees with the contract on the place: a
conversation's location (a machine and a folder) decides where tools run, a client
contributes nothing, nothing falls back, and a prompt section says where tools run. It
doesn't share the contract's variables. p3's tools inherit the worker's whole
environment, so nothing there replaces steps 1 to 3, and they stay pier's. Two of its
choices bear on step 4:

- **`location_move`**, a tool the model calls to move its own conversation, allowed
  wherever it holds the machine's "Work here" grant. Will's decision stands (no `cd`
  tool for every conversation). If one is wanted later, p3's shape is a grant per place
  rather than per conversation.
- **Its prompt section is rendered at each request** (`Tools run on <machine>, in
  <folder>.`), as pier's `<cwd>` section is. That's why `/cd` needs only a note.

## Why `/cd` needs a note

Claude Code tells the model its working directory and today's date in an environment
block near the start of each request. pi-claude-code records that block on a
conversation's first request and replays it for the life of the conversation, which
keeps the prompt cache warm; it records afresh only when the model changes. So after a
change of directory, and on every day after the first, the block is stale. In Will's
store on 2026-11-24, 498 of 1,746 answers were given under a recorded date that wasn't
that day's.

Tested with real Claude (12 trials): after `configure({ cwd })` the model worked in the
new directory every time, with or without a note, because pier's `<cwd>` section comes
after the history. A note costs about 100 tokens and keeps the cache. Workaround b
(strip the recording when the directory differs, so a fresh block is recorded) gives a
correct block for one full cache write of the history; it's kept in reserve
(`captures/cwd/act.ts`, `refresh`), for if daily use shows the stale block misleading
the model. The proper fix is pi-claude-code's (`todos/upstream.md`, "a recorded
environment block that goes stale").

## Rejected, and why

- **Filtering a project's `.env` out unless granted:** set aside by Will's axiom. The
  credentials system is where those secrets go for stronger control.
- **An allowlist for project variables:** a toolchain's variables differ per project and
  change with `devenv.nix` (83 for pier, 90 for vulcanus-proxmox), so a fixed list
  breaks tools whenever a project adds one.
- **A denylist by name** (`*TOKEN*`, `*SECRET*`, as Codex's and Claude Code's scrubs):
  misses `PM_PASS` and `PUSHOVER_USER_KEY`, and anything new.
- **The daemon's own environment as the base:** it's whatever systemd's user manager
  had when it started, which differs between a desktop login and a lingering manager.
- **Claude Code's switches** (`--exclude-dynamic-system-prompt-sections`,
  `CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT`, `CLAUDE_CODE_HIDE_CWD`): none changes the block
  pi-claude-code replays.
- **Restarting Claude Code on a directory change** isn't a fix: pi-claude-code already
  does, and replaces the fresh block with the recorded one.
- **A passwordless sudo rule for `nh os switch`:** an agent that can edit the flake it
  switches to has root (`todos/credentials.md`, tier 3).

## Wrong turns

- The first guess was that a change of directory would cost a full re-read of the prompt
  cache. Measured, it cost about 1,500 tokens of cache writes, as a cold turn does.
- The first negative control for the contract check passed everything: a flipped
  boolean ran the contract twice. Caught because it passed.
- The first probe failed to find `bash`: an empty environment has no `PATH`. The login
  shell is named by its absolute path.

## Not covered, on purpose

Reach (until isolation is built); Claude Code's own environment (the provider's, which
pi-claude-code passes on without `ANTHROPIC_API_KEY`); background processes a tool
leaves running (they keep their variables, and die only with the service's control
group); umask and resource limits beyond a timeout (the daemon's); time zone and locale
beyond the login profile. Each is a step of its own when it's wanted.

## Done when

Steps 1 to 4 are built: every tool call runs with exactly the contract's variables; a
test shows a variable set only in a pane doesn't reach a tool, and fails without the
change; the model is told of a project's secrets, and their values are redacted from
tool results; `/cd` and a new day each add their note. Then the contract goes in
`README.md`, `docs/history.md` records the reversal of 2026-10-29, `todos/remote.md` is
refreshed from what was built, and this spec and its evidence are deleted.
