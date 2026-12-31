# pier

Pi on [Pi Durable](https://earendil.com/posts/pi-durable): one daemon per host owns
every Pi session, and terminals (later web and phone) attach to it as thin clients.
Like a pier: it stays put, and boats tie up and cast off.

Pi is a trademark of Earendil Inc. This project is not affiliated with, endorsed by, or
sponsored by Earendil Inc. (See Earendil's
[Pi trademark policy](https://earendil.com/posts/pi-trademark-policy/).)

**Status:** a deliberately thin slice, in daily use: a daemon, a Unix socket, and a
terminal client drawn with Pi's own components. Claude runs on a Durable Harness
through Claude Code, with your Claude subscription, and survives a crash mid-tool, Esc,
compaction and forks (Pi 1.12.0). See [`todos/`](todos/) for what's next.

## Use

```bash
pier daemon           # the daemon, in the foreground (dotfiles runs it as a user service)
pier                  # in a project: continue its newest conversation, or start one
pier new              # start a new one
pier resume <n>       # attach to conversation #<n>
pier list [--all]     # conversations here (or everywhere), by state, as /resume lists them
pier restore          # after going back to an older pier: its store as before the upgrade
pier --tui-mode regular …  # the client in the terminal's own scrollback, not fullscreen
```

A conversation nothing was sent in isn't listed, by `pier list` or `/resume`; plain
`pier` still picks it up if it's the newest here. Starting a new one (`pier new`,
`/new`) takes an empty one in this directory that no client is attached to, with its
number, rather than leaving another behind.

In this repo, `npm run pier -- <args>`, or `node src/host/cli.ts`; the package (dotfiles
builds it with Nix) runs `dist/`, from `npm run build`. In the client,
`/help` lists the keys and commands. Enter sends, and steers while Claude works;
Alt+Enter queues a follow-up, and Alt+Up takes what's queued back into the editor. Esc
is the one way to stop a run. Leaving is another thing, `/quit` (`/exit` too) or Ctrl+C
on an empty editor (Ctrl+C clears one that isn't): it never stops a run, which goes on in the
daemon until its final answer, for `pier resume <n>` to show. Up in an empty
editor recalls the conversation's earlier messages, from every session, as in Pi. When
the daemon restarts, the client reconnects and carries on where it left off. Queued
messages stay above the editor until the run takes them in; the client's own lines
("new conversation #3", "compacting in the background", errors) go into
the transcript, and scroll away with it.

**Blocked.** When Durable has no code that fits one of a conversation's tasks, it
blocks the task rather than ending it: no installed code takes it (`missing_task`), a
newer pier started it (`task_too_old`, after going back to an older pier), or its saved
state couldn't be brought up to date (`migration_failed`). The task waits, unchanged,
and an ordinary one holds its conversation busy. Durable's remedy is the code that fits:
run the pier (or install the extension) the task needs, and it carries on where it
stopped. Esc gives it up instead, as Durable's "orphaned": none of the task's own code
runs, so whatever cleanup it would have done is skipped.

The client says so in the transcript, once: which task, why, what would run it, and
what Esc costs. The editor's border reads `⚠ Blocked: … · Esc gives it up` in place of
the working line while it lasts; `/resume`, `/tree` and `pier list` show the
conversation as `blocked`; and the daemon logs it. A blocked background task holds
nothing up and Esc doesn't reach it, so only the transcript and the log tell of it.

Typing `/` opens Pi's menu of commands, which more letters filter; a command's
argument is picked from a menu of its own, with the arrows and Enter:

- `/model` and `/thinking`: the models the daemon has credentials for, and the levels
  the conversation's model supports (one it doesn't is clamped, as Pi clamps it).
- `/resume`: every conversation, grouped by state (below), each group newest first, and
  filtered as you type (every word must match; what's left stays in its groups). A
  conversation's forks share its row, with a count (`+2 forks`), and `/tree` picks
  among them. Each row shows the state's mark, the number, the name (or the first
  message), and the directory when it isn't this one. Its counter counts the
  conversations not done, `(2/12)`; past them, the done ones by themselves, `(✓ 3/36)`.
  It opens with the conversation this pane showed last highlighted, so Enter goes back
  to it; one that's done is passed over for the one shown before it. **← on an empty
  editor** opens it, and Esc closes it; with a draft in the editor, ← moves the cursor
  as usual.
- `/fork`: one of your messages. A new conversation starts with the history before it,
  and the message goes back into the editor, as Pi's `/fork` does.
- `/tree`: the conversation's family of forks, from the root down, to switch between.
  A fork is shown by its first message of its own, with how many it has, its newest,
  and when it was last used. A fork from before the first message belongs to the family
  too. Each branch is a conversation of its own, with its own Claude Code prompt cache: going
  back to one reads its context from the cache (99.8%, measured by hand), as long as it's
  been idle under the hour pi-claude-code's cache entries last.

The client runs fullscreen, on the alternate screen, as Pi does by default: it scrolls
(PageUp, Ctrl+Home, Ctrl+End), jumps between your messages (Ctrl+Up, Ctrl+Down),
searches (Ctrl+Shift+F), copies a mouse selection, and leaves the transcript in the
terminal's scrollback when you leave. `--tui-mode regular`, Pi's flag, draws it in the
terminal's own scrollback instead.

It looks like Pi, as it's drawn by Pi's components, in Pi's theme, with your `theme`,
`hideThinkingBlock` and `showHardwareCursor` from Pi's `settings.json` (the last puts
the terminal's own cursor in the editor, so a pane that loses focus shows none, or a
hollow one when the terminal's window does):

- **Model responses** with their thinking (Ctrl+T hides it), **tool calls** in Pi's
  coloured blocks (grey while running, green done, red failed), with edits as diffs and
  long output collapsed (Ctrl+O expands it), and **compaction summaries** (Ctrl+O too).
- **Pi's working line** in the editor's border while a run goes, and after each run a
  **run line**, with the facts pine-of-glass's cachemire prints: `◍ run: 3 turns · 9s ·
  read 5.8k (99.9% cached) · wrote 1.2k · out 0.1k`.
- **A footer** as Pi's: the conversation and directory; tokens, what its model
  responses would have cost at API prices ("(sub)": you're on the plan), the context
  used, the model and thinking level; and the Claude plan's 5-hour and 7-day windows,
  as pi-quotas shows them.
- A long outage leaves no hole: the client loads what it missed. `/earlier` loads older
  messages.
- **Ctrl+Z** suspends the client to the shell, as Pi's does, and `fg` brings it back;
  the daemon, and a run in it, carries on meanwhile.

The terminal must answer Pi's color query for tool blocks' backgrounds; a tmux pane no
client is showing may not, and then they're blank.

pier says what Durable says (its README, "Concepts"): a **turn** is one model response
and its tool calls; a **run** is the turns from an input to its **final answer**, the
response with no tool calls that ends it. A conversation is busy while a run is going.

**What's ongoing.** Each conversation is in one state, the first that applies, which
`/resume`, `pier list`, the footer and the pane's title show:

| | State | When |
|---|---|---|
| `⚠` | blocked | Durable can't run one of its tasks (above) |
| `●` | working | a run is going |
| `◆` | waiting | idle, with an answer you haven't seen |
| `✓` | done | marked done, and nothing sent since |
| | ongoing | otherwise |

An answer is seen once a client shows it, scrolled to the end, in a pane with focus;
the same conversation in two panes is read by whichever has focus. A conversation
never shown since this came in isn't waiting. In a terminal that doesn't report focus
(tmux needs `focus-events on`), a pane always counts as looking: an answer is marked
seen as soon as it shows there, so a conversation open in a pane is never waiting, and
no bell rings. **`/done`** marks it done, and so does the model, with its
`conversation_done` tool, when the work is finished and nothing is left to answer (the
transcript shows `✓ done: <its reason>`). Attaching to a done conversation leaves it
done; sending a message in it makes it ongoing again.

**Names.** The model names a conversation after its work, with its `conversation_name`
tool, and renames it when the work changes, not for steps within it. **`/name <name>`**
names it yourself, and then the model can't change it; `/name` alone clears your name,
so the model may name it again. A name shows in place of the first message.

**In tmux.** The client sets its pane's title to `#24 Re-encode the Robin Hood discs ◆`
(the number, the name, the state's mark), and rings the bell when a run ends, or
blocks, while its pane has no focus. Inside tmux it also sets the pane option
`@pier-conversation` to the number, and unsets it on leaving, so a tmux config can name
windows after pier's titles only where pier runs. To have yours do so, add this to
`~/.config/tmux/tmux.conf` (or `~/.tmux.conf`); other windows keep tmux's default name:

```tmux
# Name a window after the pier conversation in it, by the title pier sets.
set -g automatic-rename on
set -g automatic-rename-format '#{?#{@pier-conversation},#{pane_title},#{?pane_in_mode,[tmux],#{pane_current_command}}#{?pane_dead,[dead],}}'
# For waiting (◆) and the bell: focus events reach pier, and a bell marks its window.
set -g focus-events on
set -g monitor-bell on
```

A running tmux reads it on `tmux source-file <that file>`. A window named by hand keeps
its name, and a window with two panes is named after its active one.

Conversations are numbered #1, #2, … on each host. Any number of panes can attach to
one conversation. Each conversation's tools run in its directory, with the variables
the environment contract gives them, and nothing of the pane's (below).

The socket and the storage are where "Where pier keeps its state" (below) says;
`PIER_SOCKET` and `PIER_STATE_DIR` move them, and `PIER_CONFIG` the configuration file.
Those three say where; what the daemon runs with is its configuration's (below), and no
variable overrides it.

## On Pi Roam

```bash
pier roam                     # in a directory: continue its newest session, or start one
pier roam new
pier roam resume [<words>]    # the session whose name has them; without, the resume dialogue
pier roam list [--all]
```

The same client on this host's [Pi Roam](https://github.com/earendil-works/pi), in place of
pier's daemon: Roam's sessions, drawn and worked in as above. It finds the default Pi by its
data directory (`PIER_ROAM_DIR` names another, as `pi-roam --dir` does), and signs in as its
owner over the private socket there, as `pi-roam` does. The sign-in is kept in
`roam-tokens.json` in pier's state directory, readable by you alone. It never starts Roam.

What's different from pier's own conversations:

- **A session has a name and no number.** Its first message names it, `/name` renames it, and
  the agent may too.
- **A new one is made with its first message**, in the project whose folder is this directory
  or the nearest above it, or in none. Until then nothing is in Roam, whatever `/model` and
  `/thinking` were set to.
- **`/done` archives it.** `/resume` and `pier roam list --all` keep it, last, as done (✓), and
  opening it brings it back: Roam shows nothing of an archived session, so it can't be read and
  stay done. In a directory that's gone, where no new session can be made, the client opens
  `/resume` instead. Its directory isn't shown, which Roam doesn't tell. While a run goes `/done` is
  refused, since archiving would stop it.
- **Esc gives back what was queued**, into the editor.
- **No `/fork` or `/tree`**, which Roam doesn't have yet, and nothing shows as blocked: such a
  session looks as if it's working, and Roam's page says why, in Session Info, under Tasks.
- **What Roam asks a person** (an approval, a question) is answered on its page; the client
  says when it waits for that.
- `/model` lists Claude Code's models and those of pi's own providers, not those of another
  plugin's provider.

The tools, their environment, the prompt and the skills are Roam's: none of what follows
applies to its sessions. The client and the server must be of the same Roam version
(`package.json` pins the client's).

## Where pier keeps its state

Each host's daemon keeps its own, in two directories. The daemon makes either one
private (0700) if it creates it, and leaves an existing one's mode as it is (the
socket's may be `/tmp`):

```
$XDG_RUNTIME_DIR/pier/              the socket ($PIER_SOCKET moves it)
└── pier.sock                       0600; removed when the daemon stops, cleared at start if stale

$XDG_STATE_HOME/pier/               the state ($PIER_STATE_DIR; default ~/.local/state/pier)
├── pier.sqlite                     every conversation on this host: Durable's store
├── pier.sqlite-wal, -shm           SQLite's write-ahead log and its index, while it's open
├── pier.sqlite.schema-<n>.bak      a copy from before an upgrade (below); at most two
├── roam-tokens.json                0600; the client's sign-in to Pi Roam, if `pier roam` was used
└── pier.sqlite.replaced.bak        the store `pier restore` replaced; at most one
```

The daemon also runs in the state directory, so Claude Code, started from it outside
any conversation's directory, sees nothing of a project. pier writes nothing else. It
reads its own configuration (below, "Configuration"), and Pi's `~/.pi/agent` (models'
settings and credentials, shared with classic Pi); its log is the daemon's standard
error (the journal, under systemd).

**The copies from before an upgrade.** A Durable release can change the store two
ways, and once a newer pier has written it, an older one can't read it: how it's laid
out (its SQLite schema; 1.8.0 went from 2 to 3), or the shape of a kind of document in
it (its version; 1.9.0 took `pi.live` from 3 to 4, each conversation's as it's next
written). So the daemon, as it starts and before it opens the store, reads the store's
schema and the newest version stored of each kind of document, and if this pier's
Durable will upgrade either:

- it copies the store first, whole and consistent (SQLite's `VACUUM INTO`, which
  takes the write-ahead log's contents too), to `pier.sqlite.schema-<n>.bak`, `<n>`
  being the schema the copy holds. A copy for documents alone has the store's schema,
  so it replaces the copy from an earlier upgrade at that schema. The copy is written
  as `….partial` and renamed when complete, so a crash leaves no half copy under the
  real name;
- it logs what it upgrades: `upgrading the store from schema <n> to <m>`, or
  `upgrading the store documents pi.live 3 to 4`, or both, then `; a copy from
  before: <path>`;
- it deletes all but the two newest copies, so an upgrade that skips a release can
  still go back two steps. Copies are only made, and so only pruned, at an upgrade:
  the newest stays until the next. Each is about the size of the store, which grows
  with every conversation: pier deletes none yet.

A daemon started while another answers on the socket stops before it touches the
store: it neither copies nor upgrades it, so the running daemon keeps a store it can
read.

A store at this pier's schema and document versions, or none yet, gets no copy. A store
a *newer* pier has written (a newer schema, or a newer version of a document) isn't
touched: the daemon stops, saying to run `pier restore` ("Going
back to an older pier", below), or that no copy is left. `pier restore` keeps the store
it replaces as `pier.sqlite.replaced.bak`, overwritten by the next restore, so a
restore can be undone.

The copies are for going back after an upgrade, on the host that made them, not a
backup of the conversations: backing up the state directory is the user's concern.
Anything may delete them once the new release is known to be good.

## Configuration

The daemon owns its configuration: `$XDG_CONFIG_HOME/pier/config.yaml`, or the file
`PIER_CONFIG` names. It's read once, when the daemon starts, which logs what it read.
No file means the defaults.

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/DArtagan/pier/main/schemas/pier-config.schema.json
model: claude-code/claude-opus-5-6   # provider/model, for new conversations
thinking: high                       # one of Pi's thinking levels
skills:                              # skill directories, absolute (below, "Skills")
  - /nix/store/…-ketch/share/skills/ketch
tools:
  variables:                         # set for every tool call
    GIT_CONFIG_GLOBAL: /home/will/.config/git/config-agent
  timeout: 600                       # seconds, for a bash call that sets none
  projectWait: 60                    # seconds a call waits for its project's environment
  maxTurns: 300                      # tool rounds one run takes, or off
```

**YAML to write, JSON to check.** The file is YAML for people, and holds JSON only, as
upstream's configuration files do (Pi's `settings.json`, Roam's `pi.json`): it's read with
YAML's JSON schema, so a bare word is a string unless it's `true`, `false`, `null` or a
number (`yes`, `0x10` and dates stay strings), and a tag, an anchor or alias, a key that
isn't a string, or a repeated key stops the daemon. What's read is checked against
`schemas/pier-config.schema.json`, which `npm run generate:schemas` writes from the
schema the daemon checks with (`src/host/config.ts`), and a test keeps in step. An
editor with YAML's language server checks and completes the file as it's written, from
the comment on the first line above. Keys are camelCase, as upstream's are.

A file that holds anything else, or a key or value pier doesn't know, stops the daemon
with the file's path, the line or field, and what's wrong. Quote a string that YAML
would read as a number or a boolean (`"1.10"`, `"true"`).

- `model` and `thinking` are what a new conversation runs with. The daemon refuses to
  start with a model it can't run.
- `tools` is what tool calls run with (below). `tools.maxTurns` (default 300, or `off`)
  is the most tool rounds one run takes: a run that reaches it stops without an
  answer, and a message goes on. It's well above the longest runs seen in daily use, so
  it stops a loop, not a long task; the daemon gives it to each conversation it opens
  that has no limit of its own.

Nix can write the file (`pkgs.formats.yaml`); otherwise it's written by hand. The service
manager (systemd, or a foreground `pier daemon`) only supervises.

## The environment tools run with

**A project** isn't a thing pier keeps: it's a conversation's working directory, and what
that directory says about itself. pier reads three things from it:

- **its environment**: what `direnv` exports for the directory, from the nearest
  `.envrc` at it or above it (below);
- **its instructions**: the AGENTS.md files from `/` down to it (Pi's walk);
- **its skills**: `.agents/skills` and `.pi/skills` in it and each directory above it, up
  to the repository's root (below, "Skills").

A credential granted to a directory is granted to everything under it, so "granted to a
project" means granted to its directory, and its `.worktrees/<branch>` with it. Two
conversations in one directory share a project.

**A worktree's `.envrc`.** direnv allows a file by its path, so a new git worktree's
`.envrc` is blocked though it's the file allowed in the main checkout. pier allows it
then, itself, and logs that it did, when another worktree of the same repository (the
main checkout, or another linked one, as `git worktree list` says) holds the same
file, byte for byte, at the same place, and direnv allows it there. Anything else stays
blocked until you run `direnv allow`: an `.envrc` changed in the worktree (by the model
too), one with no allowed match, one outside a repository, and one denied in the
worktree (`direnv deny`), which is never allowed. A file that changes while pier allows
it is denied again. So approving a project's `.envrc` once covers its worktrees, and
nothing a conversation edits is trusted on its own.

A tool call gets exactly these variables, later ones winning, and nothing else: not the
daemon's own, not the pane's. An allowlist, never a denylist (`src/layer/environment.ts`).

- **Base:** the user's login shell (`getent passwd`), run once at the daemon's start as
  a new terminal runs it: as an interactive login shell (`-l -i -c`), so the files where
  many add to `PATH` are read too (`.bashrc`, `.zshrc`, `config.fish`), else as a login
  shell (`-l -c`), each within 15 s. It starts with only what a terminal starts one
  with (`HOME USER LOGNAME SHELL PATH TERM LANG TMPDIR ZDOTDIR XDG_CONFIG_HOME`), and
  writes its environment to a file in a private folder, so a greeting or a prompt in a
  startup file isn't mistaken for it. As Roam's `pi.shell-env` plugin does. Then it's
  kept to `HOME USER LOGNAME SHELL PATH LANG LC_* TZ TZDIR TMPDIR LOCALE_ARCHIVE NIX_PATH
  NIX_PROFILES NIX_USER_PROFILE_DIR TERMINFO_DIRS XDG_DATA_DIRS XDG_CONFIG_DIRS`, and
  `TERM=dumb`. A change to the profile reaches tools at the daemon's next start. Not
  `XDG_RUNTIME_DIR`: D-Bus clients find the session bus there without an address, and
  through it the keyring's Secret Service. Without it, the common clients (systemd's
  `busctl`, libdbus's `dbus-send`) find no bus; some don't need it, though: SecretSpec's
  keyring provider looks in `/run/user/<uid>/bus` itself, and reads the keyring from a
  tool all the same. A tool that needs `XDG_RUNTIME_DIR` (a socket kept there) is given it
  in `tools.variables`. pier's own socket is the daemon's, not a tool's.
- **Project:** `direnv export json` in the conversation's directory, given the whole
  login environment (direnv reports a difference against what it's given). Only an
  allowed `.envrc` runs. A project's `.env`, if its `.envrc` loads it, passes as it is:
  pointing a conversation at a project grants it the project's secrets. Evaluated in the
  background and cached per directory, again when a file direnv watches changes (the
  `.envrc`, devenv's files, `direnv allow`). A call waits for an evaluation up to
  `tools.projectWait`, then runs without it; the prompt says when the project's
  environment is still being prepared, isn't allowed, or failed.
- **Agent settings:** the configuration's `tools.variables`, such as `GIT_CONFIG_GLOBAL`
  or `PAGER=cat`. **Never a secret's value:** the file is plain text, and Nix writes it
  into the store, which every user can read. A setting may name where a credential is (a
  path, a socket), never hold it.
- **Identity:** `PIER=1` and `PIER_CONVERSATION=<host>#<number>`, as `thenixbeast#3`.

A call runs in bash, non-login and non-interactive, with stdin closed and no terminal,
in the conversation's directory, under `tools.timeout` when the model sets none. `read`,
`write` and `edit` take no environment.

So a `nix shell`, an `export` or an `ssh-agent` in a pane doesn't reach tools: put it in
the project's `.envrc`, or in `tools.variables`. **Variables aren't a boundary.** A tool
runs as you: it can still read `~/.ssh`, reach an SSH agent, the tmux server or the
session bus (and the keyring on it) by its socket's path, and read other processes'
environments in `/proc` (`scripts/environment/` checks both kinds). Leaving variables out
stops accidental use, not a deliberate one; only isolation would. Claude Code's own
environment is the daemon's, which pi-claude-code passes on: it's the provider's, not a
tool's.

## Credentials

What a tool may act as elsewhere: none by default. Each credential is named in the
configuration, its value left in a file where it already lives (sops-nix's
`/run/secrets/…`, or any file readable only by you), and granted everywhere or to some
directories and everything under them (`src/layer/credentials.ts`). The configuration
holds paths, never a value. Two kinds:

```yaml
credentials:
  github:                              # a token, read from its file at each call
    token: /run/secrets/pier/github_token
    variables: [GH_TOKEN]              # given as these; the first is git's
    git: [github.com]                  # git gets it over HTTPS for these hosts
    grant: everywhere
  pushover:                            # a token for something else: variables only
    token: /run/secrets/pier/pushover_token
    variables: [PUSHOVER_TOKEN]
    grant: [/home/will/repositories/mini-nas]
  infrastructure:                      # an SSH key, which never reaches a tool
    sshKey: /run/secrets/pier/ssh_key
    destinations: [root@vulcanus.forge.local, root@mini-nas.forge.local]
    grant: [/home/will/repositories/vulcanus-proxmox]
```

- **A token** is read at each call, so a rotated one needs no restart. A granted call
  gets it in its `variables`; that's all a token does unless it names `git` hosts, so
  any token (an API key, a webhook's) is one. For each `git` host, git gets it through a credential
  helper that reads the variable, so git's config never holds the value. `git@host:`
  and `ssh://git@host/` remotes are rewritten to HTTPS, so a repository's SSH remote
  pushes with the token, unchanged. No credential helper from your own git config is
  asked first. `GIT_TERMINAL_PROMPT=0`: nothing waits on a prompt.
- **An SSH key** is loaded, when the daemon starts, into an `ssh-agent` of its own,
  started by the daemon and ended with it, holding that key alone. The key is
  restricted to its `destinations` (`ssh-add -h`), checked against their host keys in
  `~/.ssh/known_hosts` and `/etc/ssh/ssh_known_hosts` (or `knownHosts`), so the agent
  refuses to sign for any other host, by host key, whatever name it's reached by. A
  destination with no known host key is left out, and logged. A granted call gets the
  agent's socket as `SSH_AUTH_SOCK`, never the key. A port other than 22 is written
  `user@[host]:port`.

The daemon logs each credential as ready or unavailable, and why. A call that's given
credentials records their names as a diagnostic on its result (`Credentials given:
github`), which the model sees too, so a transcript says which calls could have used
which. The prompt lists what's granted in the conversation's directory, by name. A
granted token's value is replaced with `[redacted: <name>]` in bash's output as it
streams, and in every tool's result, `read`'s included, before either is stored or
shown; and in the file a long output is spilled to (`Full output: <path>`, written by
Durable from the raw stream), once the call ends. A value split across two chunks of
output is caught in the result, not while it streams; one that's transformed (base64,
split by the command) isn't caught at all.

As with variables, this isn't a boundary: a tool runs as you, and can read a
credential's file itself. It keeps credentials from calls that weren't granted them,
and out of the transcript; only isolation would stop a deliberate use.

## Layout

- `src/layer/` is what carries over to Earendil's Pi Roam (`docs/vision.md`), and never imports the
  host:
  - `claude-code-directories.ts` has Claude Code run in each conversation's directory, for the
    daemon and the Roam plugin;
  - `claude-code.ts` loads Earendil's
    [pi-claude-code](https://github.com/earendil-works/pi-claude-code), the provider that
    sends requests through Claude Code (below);
  - `prompt.ts` builds the system prompt from AGENTS.md files, found the way Pi finds
    them;
  - `skills.ts` lists the skills the model is offered (below);
  - `environment.ts` is the environment contract: the variables tool calls run with
    (above);
  - `credentials.ts` is what they may act as elsewhere: tokens, SSH keys in an agent of
    the daemon's, their grants and their redaction (above);
  - `roam/` is a client of Pi Roam: signing in, its sessions, and a session's conversation.
    `api.ts` is all it takes of Roam's `/v1`, which the build bundles
    (`scripts/roam/bundle-api.ts`), as Roam is a development dependency.
- `src/host/` is what goes when pier has moved onto Roam, but for the terminal client's drawing: `daemon.ts` runs the Harness and
  serves it on the socket, `protocol.ts` is what goes over it (the daemon checks each
  request against its schemas), `client.ts` and `tui.ts` are the client (`commands.ts`
  its slash commands and their menus; `connection.ts` what it needs of the daemon or of Roam,
  and `roam.ts` Roam's side of that), and `cli.ts` is `pier` (`config.ts` the daemon's
  configuration, `defaults.ts` the model it runs).
- `roam/` holds pier's plugins for Pi Roam, which pier is moving onto (`todos/roam.md`), one
  folder each, with its tests:
  - `claude-code/`, Claude through pi-claude-code, with what pier's daemon does around it
    (its README).
- `scripts/` holds the tools pier's upkeep runs:
  - `gate/`, the gate: real Claude Code turns against a Durable Harness, each step in
    its own process so it can be killed;
  - `update/`, the mechanical steps of a Pi update (`docs/updating.md`): upstream's
    clones and changelogs, pier's copies of Pi, the wire format, and the live store on
    a copy, its way back included;
  - `environment/`, tool commands run as the environment contract does (above),
    outside any terminal: what works, what's kept out (`contract-check.mjs`), and what
    a tool can still reach as you (`authority-check.mjs`);
  - `roam/`, for the Roam plugins: `bundle.ts` makes pi-claude-code fit for one, and
    `gate.ts` runs the plugin against the real Claude Code in a real Roam server; and
    `bundle-api.ts`, for `pier roam`;
  - `generate-schemas.ts`, which writes `schemas/` (`npm run generate:schemas`).
- `schemas/` holds the configuration file's JSON Schema, generated, and shipped in the
  package (above, "Configuration").
- `bench/` holds measurements rerun at each Pi update: `wire.ts`, what a conversation
  watch sends, and `transcript.ts`, the terminal client with a long transcript.
- One-off measurements, a spec's research, go in `captures/` (AGENTS.md, "Captures"),
  and the spec's evidence quotes what they showed.
- `test/` holds offline tests, with a faux model in place of Claude: the daemon and its
  clients over a real socket, the prompt, and the provider's loading.
- `todos/` holds specs for work not yet done, each with the evidence it rests on beside
  it (`<name>.evidence.md`); `todos/README.md` says how they're written.
- `docs/` describes pier as it is now; `docs/README.md` lists what's there:
  - `docs/vision.md` says what pier is for, and how it changes as Pi Roam does.
  - `docs/principles.md` holds the principles all work on pier keeps to.
  - `docs/releasing.md` says how release-please makes versions.
  - `docs/updating.md` says how to move pier to a new Pi release, and its dependencies
    with it.
  - `docs/history.md` records Will's decisions, the gate's findings and the wrong
    turns.
  - `docs/upstream.md` holds what pier relies on from Earendil, and where Earendil is
    going, as last read.

## Commands

```bash
direnv allow          # once; or `devenv shell`. Installs node_modules and the git hooks.
npm test              # offline unit tests (also a pre-commit hook)
npm run check         # typecheck (also a pre-commit hook)
npm run build         # compile src/ to dist/, which the package's `pier` runs, and bundle:roam
npm run bundle:roam   # pi-claude-code's bundles for the Roam plugin
npm run test:roam     # the Roam plugins' and `pier roam`'s offline tests, in a real Roam server
devenv test           # all of these
npm run gate          # the gate: about twenty Opus turns on your Claude Code login
npm run gate:roam     # the Roam plugin's: about ten; needs Node 26.15.1
```

The gate prints a PASS/FAIL line per check and leaves its state directory in `/tmp`: the
SQLite storage, and every event (`transcript.jsonl`).

## Claude, through Claude Code

pier talks to Claude with Earendil's pi-claude-code. It sends each request through
`claude -p`, on Claude Code's own login, so it uses your Claude subscription. Claude
Code only talks to the model; Durable runs the tools. It's a plain pi-ai provider,
registered with `ModelRuntime.registerNativeProvider()`, so it needs nothing from Pi's
extension API. Its models are `claude-code/<model>`.

**Its models are what your Claude Code offers.** pi-claude-code's own list stops at the
models it knew when it was written, so the daemon asks Claude Code which it offers each
time it starts, as Pi does, and logs them ("Claude Code's models: …"). A new model
arrives with a Claude Code that knows it, at the daemon's next start. Each takes its
name, price and context window from Pi's own list of Anthropic's models, so a model Pi
doesn't know yet is listed with a price of $0 and a 200k window. The answer is kept in
`~/.pi/agent/models-store.json`, for when Claude Code can't be asked. The default,
`claude-code/claude-opus-5-6`, needs Claude Code 2.1.354 or later; with an older one
the daemon won't start, and says to update it, or to set another `model`.

Things a host must know, all found by the gate:

- **Release each conversation's warm Claude Code process.** pi-claude-code keeps one
  per conversation for straight continuations, and frees it when pi-ai's
  `cleanupSessionResources(sessionId)` is called with the conversation's provider
  session id. Pi does that when a session ends. Durable does it only when the Harness
  closes, so pier's daemon also does it once a conversation has idled for five
  minutes.
- **Claude Code would run in the host's directory**, which it reports to the model as
  its working directory: pi-claude-code starts it in `process.cwd()`, and nothing in a
  request names a directory. pier's `ConversationDirectories` extension records each
  conversation's directory before its requests, and the provider pier loads runs each
  request in a scope where `process.cwd()` answers it
  (`src/layer/claude-code-directories.ts`, which the Roam plugin's bundle takes in too).
  A provider option upstream would replace that. When that directory is gone, as a removed
  worktree's is, the request ends with an error that says so, and nothing is sent; no other
  directory is used in its place, and no new conversation starts there. Once it's back, the
  conversation goes on.
- **It spawns Claude Code detached**, as Durable spawns tools, so only a control-group
  kill reaps them if the host dies.
- **The prompt cache** survives an idle conversation for up to an hour: every entry is
  written with a 1-hour lifetime.

pier first used pi-claude-bridge instead, through a shim standing in for Pi's extension
API. It's in git history, and `docs/history.md` records what it took.

## Skills

The prompt lists the skills the model may use, in the
[agentskills.io](https://agentskills.io) format: each skill's name, description and
`SKILL.md`. When a task matches one, the model reads its `SKILL.md` with the `read` tool,
then runs the command it describes with `bash`, under the environment contract (above).
So the command must be on the login shell's PATH, or the project's. They come from two places, read before each
request, so a change shows on the next one:

- **`skills`** in the configuration: the daemon's skill directories, absolute paths.
  Each is one skill (holding `SKILL.md`) or a directory of them. Point it
  at a package's `share/skills/<pname>`, where nixpkgs' `installAgentSkills` hook puts
  a package's skills (`share/skills/<pname>/<skill>/SKILL.md`). The daemon reads it
  when it starts, and logs the list.
- **The project's own**: `.agents/skills` and `.pi/skills` in the conversation's
  directory and each one above it, up to the repository's root (`.git`); outside a
  repository, only its own directory.

When two skills share a name, the project's wins, then the nearer directory, then the
earlier one in the list. pier reads nothing of classic Pi's for skills: not
`~/.pi/agent/skills`, not `settings.json`, not Pi packages. Without `skills`, only
projects' skills are offered.

**No trust check.** A project's skills load without asking, as its AGENTS.md does. A
repository you open can put instructions in the prompt either way, and a prompt on
skills alone would protect little.
agentskills.io suggests gating them on trust, as classic Pi does. Isolating what a
conversation can reach is the place to revisit this.

## Known gaps

- A tool call has no timeout unless the model sets one: Durable's bash has no default.
- One environment per conversation: two panes in different shells on one conversation
  take turns deciding it.
- `pier` (continue) scans up to 500 conversations each time.
- The protocol has no backpressure: a slow client's socket buffers.
- The socket is chmodded to 0600 just after it starts listening; in its 0700 directory
  that gap doesn't matter.
- A project's skills load without asking, as its AGENTS.md does (below, "Skills").
- Images show only as Pi's placeholders (`[Image: [image/png] 64x64]`): Alacritty has
  no image protocol, and pi-tui shows none under tmux. Claude sees them: by hand, it read
  a PNG and named its colour.

## Versions

Pi's packages are pinned exactly in `package.json`, all to one release (1.12.0). Pi
Durable is experimental, and breaking changes land in minor and even patch releases,
so bump them together and deliberately, as `docs/updating.md` says.

**Going back to an older pier.** After a release that upgraded the store, an older
pier can't read it; the daemon copied it first ("Where pier keeps its state", above).
A pier that finds a store a newer one has written stops, saying to run `pier restore`.
A release from before that check stops with Durable's own words: "SQLite schema version
3 is newer than supported version 2" for the layout, or, for a document, "Document
35601 (pi.live) has newer version 4 than 3" (0.9.x, which `pier restore`s the copy all
the same: it finds it by its schema, and the copy's is the store's). To go back:

1. Install the older pier (for NixOS, switch to a generation before the update).
2. `systemctl --user stop pier`, then `pier restore`, with the older pier. It puts back
   the newest copy that pier can read, keeps the store it replaces as
   `pier.sqlite.replaced.bak`, and refuses while a daemon is running.
3. `systemctl --user start pier`.

What was written after the upgrade is lost. Only pier releases with this command can
restore; going back to one older than that means putting the copy in place by hand
(stop the daemon, copy it over `pier.sqlite`, and delete `pier.sqlite-wal` and
`pier.sqlite-shm` beside it).

pier doesn't follow the Pi that nixpkgs ships. Its packages come
from its own lockfile, so nothing ties the two together. What pier shares with classic
Pi is `~/.pi/agent`: settings and credentials.

pi-claude-code isn't on npm. It's pinned to a commit, as a GitHub tarball
(`codeload.github.com`), so installs need no git and no SSH key.

## License

MIT
