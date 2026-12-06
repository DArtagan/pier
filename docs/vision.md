# What pier is for

Why pier exists, what it's for, and how it should change as pi and p4 do.
`docs/principles.md` says how to work on it; this says why. Written 2026-11-16, from
that day's conversation, at Will's request. It describes Claude's framing, which Will
asked to have written down; anything he changes takes precedence.

**p3 is now p4** (2026-12-06). Earendil replaced p3, "Pi Roam", with p4 on 2026-12-04:
the same aim (one Pi per person, a server and a worker per session, everything a
plugin) on a reworked plugin API (`docs/upstream.md`, "Earendil's direction"). Where
this doc said p3, it now says p4; the plan below is otherwise as it was. What Will
decided about p4 that day is in `docs/principles.md`, sections 2 and 6, and how pier
stays aligned with it in `docs/upstream.md`, "Staying aligned with p4".

## The ecosystem, by layer

| Layer | Who owns it | What it is |
|---|---|---|
| Models | pi-ai; Claude Code, through pi-claude-code | Talking to models. Through pi-claude-code, Claude Code is the gateway to Will's Claude subscription, not an agent. |
| Harness | Pi Durable | Persistent sessions: a turn survives crashes and restarts; branches; compaction. |
| Isolation | pi-env, Gondolin | Where tools run: this machine, over SSH, micro-VMs. |
| Distribution | Chord | State between processes and devices, plugins, hot reload. |
| Interfaces | pi-tui; React and Elanor | What a person looks at. |
| Apps | classic `pi` (no Durable); p2 and p4 (p3, "Pi Roam", until 2026-12-04), on Durable and Chord, with macOS and Windows apps around p4; third parties such as pi-web | Products built from the layers above. |
| Services | Radius | Earendil's paid gateway, relay, backups, sign-in, and later hosting. |

pier is a small app on the layers Earendil treats as stable (pi-ai, Durable, pi-tui),
with pi-claude-code. It leaves out the ones still moving: Chord's app kit, which
moved into p3 and now p4, and Radius.

## pier's three jobs

1. **A stopgap:** Durable sessions in tmux panes now, before p4 can hold a
   conversation. It ends when p4 does that well enough.
2. **A test bed:** running Durable for real, and finding what breaks. The gate and the
   runs by hand found that:
   - a request's abort signal ends with its task step;
   - tools and Claude Code escape a process-group kill;
   - output is shown before it's stored;
   - Claude Code reports its own working directory to the model;
   - Claude Code processes leak unless released.

   p4 will meet these too. The knowledge outlives the code.
3. **Will's layer:** what's specific to Will rather than to Pi. Earendil has no reason
   to build it, and p4's docs don't mention Claude Code. It's the part meant to last:
   - Claude through his subscription;
   - NixOS packaging and systemd;
   - the pane's environment (devenv, SSH) reaching the agent's tools;
   - his AGENTS.md, skills and tools (Todoist, Calendar through `gog`, ketch,
     mini-nas);
   - local-first data, and the tailnet.

## The code: layer and host

The two jobs that last and the one that doesn't live apart:

- **`src/layer/`** is what carries over to p4, as plugins: the provider
  (`claude-code.ts`, with `ConversationDirectories`) and the prompt (`prompt.ts`). New
  tools, automations and providers go here. It may use pi's and Durable's packages,
  never the host: `test/layer.test.ts` fails if it imports anything from
  `src/host/`.
- **`src/host/`** is what's thrown away when p4 takes over: the daemon, the
  protocol, the client, the terminal client, the web UI and the CLI. It uses the
  layer.

## What to build on it

- **Worth building:** it carries over, and only Will would build it.
  - Will's tools as Durable extensions in the layer: Todoist, Calendar, ketch,
    mini-nas.
  - Long-running and scheduled work. Durable sleeps until a time durably (a morning
    check of the backups, watching a pull request), and its next release lets a tool
    park until an outside signal. This is what Durable has that classic pi doesn't.
  - Notifications when a run waits or fails (Pushover, from mini-nas's todo).
  - The Nix module and user service, which become the way to run p4 on Will's hosts
    once p4 ships as a package.
- **Building by Will's decision, though it won't carry over:**
  - the terminal client, made good for daily use (done 2026-11-17; `docs/history.md`,
    "The terminal client, for daily use"), changed further as daily use asks;
  - a web UI on Elanor, reachable locally and over the tailnet, phone first
    (`todos/web.md`). Will, 2026-11-16: what Earendil will build is unclear, and he
    wants it sooner. If p4's web UI covers most of the same ground, pier's is
    deprecated.
- **If daily use asks:** an ACP adapter, so Zed can attach to a conversation;
  bringing classic pi sessions into pier.
- **Not worth building** (`docs/principles.md`, section 1): several users, a plugin
  system, Radius, public exposure, an orchestration UI. They're p4's core, and building
  them in pier means building them twice.

## How it changes as p4 does

| When | pier |
|---|---|
| Now to early December | The thin slice in daily use; packaging; the terminal client for daily use; the web UI; Will's tools as layer extensions. |
| p4 ships a release that holds a conversation | Run p4 beside pier, with pi-claude-code as a p4 model provider plugin. The gate turns into a check of p4 with Will's provider. |
| p4's web UI covers most of what pier's does, on Will's hosts and phone | pier's web UI is deprecated and removed (Will, 2026-11-16). |
| p4 also has environments, the prompt from AGENTS.md, and a usable terminal client | The layer becomes p4 plugins, and the host retires. `pier` becomes Will's p4 plugins, his Nix module, and the gate. |
| p4 drifts from self-hosting (Radius first, or hosted first), or from Claude subscriptions | pier stays as the lightweight local host for Durable. It needs Durable, not p4. |

The last row is why pier is kept, thin, rather than dropped. Earendil's dated plan (in
p3's decisions, 2026-11-13) was "Dec 1 Pi Roam, Dec 18 Org Devices …, February
hosted", and its business is Radius. Will's principles (local first, his own
subscription, no hosted service in the path) won't always be p4's priorities.

The early-December check, made 2026-12-06: on 1 December p3 was frozen, and on
4 December removed. p4 holds a conversation in its web page, with models (pi-ai's
built-in providers), environments (this device only) and a transcript; the prompt
(instructions and skills) isn't ported yet, there's no terminal client, and there's no
release. None of the table's rows has fired. From here the rows are checked at each pi
update (`docs/updating.md`, "Earendil's app"), not on a date.

## The long-term vision

- **Earendil's**, in p3's and p4's own words: "one Pi per person". A persistent, fully
  extensible agent instance, which agents can write plugins for, reachable from any
  device. Then extended to organisations, and hosted by Earendil, with Radius
  connecting it all.
- **Will's** (2026-10-28):
  - the interface separated from the harness;
  - terminal, web and phone access;
  - isolated agent environments;
  - eventually orchestration.

  Much the same vision. They differ in where it runs and whose services it depends on.
- **The end state pier aims at:** Will's Pi on Will's machines. Earendil's p4 provides
  the interfaces, sessions and distribution. Will's layer adds the provider, his tools
  and automations, isolation through pi-env and Gondolin on his own machines, and Nix to
  deploy it. pier gets there early, learns what breaks, and keeps a way out.
