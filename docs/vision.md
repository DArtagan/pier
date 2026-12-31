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
| Apps | classic `pi` (no Durable); Pi Roam, Earendil's app, on Durable and Chord, with macOS and Windows apps around it; third parties such as pi-web | Products built from the layers above. |
| Services | Radius | Earendil's paid gateway, relay, sign-in, and later backups and hosting. Pi Roam works without it. |

pier is a small app on the layers Earendil treats as stable (pi-ai, Durable, pi-tui),
with pi-claude-code. It's moving onto Pi Roam, which is released, as an alpha, and
covers most of what pier's host does (`todos/roam.md` has the order). Radius stays out.

**Pi Roam is the layer that moves most.** It's an alpha, and its plugin API is young. So
what pier builds against it is kept small (`docs/principles.md`, section 2).
What Roam is now is in `docs/upstream.md`, "Earendil's direction".

## pier's three jobs

1. **A stopgap:** Durable sessions in tmux panes, until Pi Roam holds a conversation
   well enough for Will's use. What it lacks for that is a terminal client and the
   environment his tools run with.
2. **A test bed:** running Durable for real, and finding what breaks. The gate and the
   runs by hand found that:
   - a request's abort signal ends with its task step;
   - tools and Claude Code escape a process-group kill;
   - output is shown before it's stored;
   - Claude Code reports its own working directory to the model;
   - Claude Code processes leak unless released.

   Pi Roam meets these too: a command outlives its killed worker, and Claude is told the
   server's directory. The knowledge outlives the code.
3. **Will's layer:** what's specific to Will rather than to Pi. Earendil has no reason
   to build it. It's the part meant to last:
   - Claude through his subscription, which Roam has only through others' plugins;
   - NixOS packaging and systemd;
   - the environment the agent's tools run with: the login profile, each project's
     devenv, his agent settings, and his credentials;
   - his AGENTS.md, skills and tools (Todoist, Calendar through `gog`, ketch,
     mini-nas);
   - local-first data, and the tailnet.

## The code: layer and host

The two jobs that last and the one that doesn't live apart:

- **`src/layer/`** is what carries over to Pi Roam, as plugins: the provider
  (`claude-code.ts`; `claude-code-directories.ts`, which the plugin shares), and the environment contract with
  its credentials (`environment.ts`, `credentials.ts`). Roam has its own prompt and
  skills, in place of `prompt.ts` and `skills.ts`. The layer may use pi's and Durable's
  packages, never the host: `test/layer.test.ts` fails if it imports anything from
  `src/host/`.
- **`src/host/`** is what goes when pier has moved onto Roam: the daemon, the protocol,
  the store's backups and the CLI. It uses the layer. The terminal client's drawing
  is the exception: it draws Durable's own view, which Roam serves too, so it carries
  over with a new connection under it.

## What to build on it

- **Worth building:** it carries over, and only Will would build it.
  - The environment contract and credentials as a Roam plugin.
  - The Nix module and user service that run Roam on Will's hosts.
  - The terminal client on Roam, thin, until Earendil's own is good enough.
  - Will's tools, as Roam plugins: Todoist, Calendar, ketch, mini-nas.
- **Look for a plugin first:** scheduled work and notifications. Durable sleeps until a
  time durably, and Roam plugins already build on it, Mario's among them.
- **If daily use asks:** bringing classic pi sessions along.
- **Not worth building** (`docs/principles.md`, section 1): a web UI, several users, a
  plugin system, Radius, public exposure, an orchestration UI. They're Roam's core, and
  building them in pier means building them twice.

## How it changes as Pi Roam does

| When | pier |
|---|---|
| Roam is released and holds a conversation: **now** | Run it beside pier. The layer moves into Roam plugins, one piece at a time. pier's host gets fixes and pi updates, and no new features. |
| A terminal client works on Roam, Earendil's or pier's | Will's conversations move, and he works in Roam. His environment and credentials follow as a plugin. |
| Will works in Roam and misses nothing he needs | The host retires. `pier` becomes Will's plugins, his Nix module, the terminal client, and the gate, as a check of Roam with his provider. |
| Earendil ships a terminal client that's good enough | pier's is removed. |
| Roam drifts from self-hosting (Radius first, or hosted first), or from Claude subscriptions | pier stays as the lightweight local host for Durable. It needs Durable, not the app. |

The rows are events, not dates, and they're checked at each pi update
(`docs/updating.md`, "Pi Roam").

The last row is why pier's host is kept until Roam has proved itself, rather than
dropped now. Earendil's business is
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
- **The end state pier aims at:** Will's Pi on Will's machines, one on each. Roam
  provides the interfaces, sessions and distribution. Will's layer adds the provider,
  the environment, his tools and automations, isolation through pi-env and Gondolin on
  his own machines, and Nix to deploy it. pier gets there early, learns what breaks,
  and keeps a way out.
