# What pier is for

Why pier exists, what it's for, and how it changes as pi and Earendil's own app do.
`docs/principles.md` says how to work on it; this says why. It's Claude's framing,
written down at Will's request; anything he changes takes precedence.

## The ecosystem, by layer

| Layer | Who owns it | What it is |
|---|---|---|
| Models | pi-ai; Claude Code, through pi-claude-code | Talking to models. Through pi-claude-code, Claude Code is the gateway to Will's Claude subscription, not an agent. |
| Harness | Pi Durable | Persistent sessions: a turn survives crashes and restarts; branches; compaction. |
| Isolation | pi-env, Gondolin | Where tools run: this machine, over SSH, micro-VMs. |
| Distribution | Chord | State between processes and devices, plugins, hot reload. |
| Interfaces | pi-tui; React and Elanor | What a person looks at. |
| Apps | classic `pi` (no Durable); Earendil's app, p4, on Durable and Chord, with macOS and Windows apps around it; third parties such as pi-web | Products built from the layers above. |
| Services | Radius | Earendil's paid gateway, relay, backups, sign-in, and later hosting. |

pier is a small app on the layers Earendil treats as stable (pi-ai, Durable, pi-tui),
with pi-claude-code. It leaves out the ones still moving: Chord's app kit, which lives
in Earendil's app, and Radius.

**Earendil's app is the layer that moves most.** It's replaced as it's designed: p3
lasted three weeks before p4 took its place on a new plugin API, and its dates went
with it. pier stands on the layers below, so a replacement costs it nothing, and it
aims at the app's shape (Durable extensions, pi-ai providers), never its API
(`docs/principles.md`, section 2). What the app is now is in `docs/upstream.md`,
"Earendil's direction".

## pier's three jobs

1. **A stopgap:** Durable sessions in tmux panes, until Earendil's app holds a
   conversation well enough for Will's use.
2. **A test bed:** running Durable for real, and finding what breaks. The gate and the
   runs by hand found that:
   - a request's abort signal ends with its task step;
   - tools and Claude Code escape a process-group kill;
   - output is shown before it's stored;
   - Claude Code reports its own working directory to the model;
   - Claude Code processes leak unless released.

   Earendil's app meets these too. The knowledge outlives the code.
3. **Will's layer:** what's specific to Will rather than to Pi. Earendil has no reason
   to build it, and its app doesn't mention Claude Code. It's the part meant to last:
   - Claude through his subscription;
   - NixOS packaging and systemd;
   - the environment the agent's tools run with: the login profile, each project's
     devenv, his agent settings, and later his credentials;
   - his AGENTS.md, skills and tools (Todoist, Calendar through `gog`, ketch,
     mini-nas);
   - local-first data, and the tailnet.

## The code: layer and host

The two jobs that last and the one that doesn't live apart:

- **`src/layer/`** is what carries over to Earendil's app, as plugins: the provider
  (`claude-code.ts`, with `ConversationDirectories`), the prompt (`prompt.ts`) and the
  skills (`skills.ts`). New tools, automations and providers go here. It may use pi's
  and Durable's packages, never the host: `test/layer.test.ts` fails if it imports
  anything from `src/host/`.
- **`src/host/`** is what's thrown away when Earendil's app takes over: the daemon,
  the protocol, the client, the terminal client, the web UI and the CLI. It uses the
  layer.

## What to build on it

- **Worth building:** it carries over, and only Will would build it.
  - Will's tools as Durable extensions in the layer: Todoist, Calendar, ketch,
    mini-nas.
  - Long-running and scheduled work. Durable sleeps until a time durably (a morning
    check of the backups, watching a pull request), and a tool can park until an
    outside signal. This is what Durable has that classic pi doesn't.
  - Notifications when a run waits or fails (Pushover, from mini-nas's todo).
  - The Nix module and user service, which become the way to run Earendil's app on
    Will's hosts once it ships as a package.
- **Building by Will's decision, though it won't carry over:**
  - the terminal client, in daily use, changed as daily use asks;
  - a web UI on Elanor, reachable locally and over the tailnet, phone first
    (`todos/web.md`), because Will wants one sooner than Earendil's. When he takes it
    up, it's compared afresh with what Earendil's app offers then. If that covers most
    of the same ground, pier's is deprecated.
- **If daily use asks:** an ACP adapter, so Zed can attach to a conversation;
  bringing classic pi sessions into pier.
- **Not worth building** (`docs/principles.md`, section 1): several users, a plugin
  system, Radius, public exposure, an orchestration UI. They're the core of
  Earendil's app, and building them in pier means building them twice.

## How it changes as Earendil's app does

| When | pier |
|---|---|
| Until any row below | The thin slice in daily use; packaging; the terminal client; Will's tools as layer extensions. |
| The app ships a release that holds a conversation | Run it beside pier, with pi-claude-code as its model provider plugin. The gate turns into a check of the app with Will's provider. |
| The app's web UI covers most of what pier's does, on Will's hosts and phone | pier's web UI is deprecated and removed. |
| The app also has environments, the prompt from AGENTS.md, and a usable terminal client | The layer becomes the app's plugins, and the host retires. `pier` becomes Will's plugins, his Nix module, and the gate. |
| The app drifts from self-hosting (Radius first, or hosted first), or from Claude subscriptions | pier stays as the lightweight local host for Durable. It needs Durable, not the app. |

The rows are events, not dates, and they're checked at each pi update
(`docs/updating.md`, "Earendil's app"). None has happened yet.

The last row is why pier is kept, thin, rather than dropped. Earendil's business is
Radius, and its plan ends in hosting. Will's principles (local first, his own
subscription, no hosted service in the path) won't always be its priorities.

## The long-term vision

- **Earendil's**, in its app's own words: "one Pi per person". A persistent, fully
  extensible agent instance, which agents can write plugins for, reachable from any
  device. Then extended to organisations, and hosted by Earendil, with Radius
  connecting it all.
- **Will's:**
  - the interface separated from the harness;
  - terminal, web and phone access;
  - isolated agent environments;
  - eventually orchestration.

  Much the same vision. They differ in where it runs and whose services it depends on.
- **The end state pier aims at:** Will's Pi on Will's machines. Earendil's app provides
  the interfaces, sessions and distribution. Will's layer adds the provider, his tools
  and automations, isolation through pi-env and Gondolin on his own machines, and Nix to
  deploy it. pier gets there early, learns what breaks, and keeps a way out.
