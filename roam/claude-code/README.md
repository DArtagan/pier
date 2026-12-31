# Claude Code

Claude's models in Pi Roam, through the `claude` command on the Pi's machine and its own login, so a
Claude subscription pays. It's Earendil's [pi-claude-code](https://github.com/earendil-works/pi-claude-code),
unmodified, at the commit pier pins: Claude Code only talks to the model, and Roam runs the tools.

Pi is a trademark of Earendil Inc. This project is not affiliated with, endorsed by, or sponsored by Earendil Inc.
(See Earendil's [Pi trademark policy](https://earendil.com/posts/pi-trademark-policy/).)

## What it adds

- **A model provider, "Claude Code"** (`pier.claude-code.models`), made by the plugin at Global: every session may
  use it. It has nothing to sign in to here: run `claude auth login` in a terminal on the machine.
- **The models Claude Code lists**, asked at start, every four hours, and by Refresh models. The last list is kept
  for when it can't answer.
- **The session's folder as Claude's working directory.** Claude Code tells the model where it was started, so each
  request starts it in its conversation's folder. For a session on another machine it's the home directory.

On each answer it leaves the plan's limits as Claude Code reported them (the diagnostic `claude-code.rate-limit`).

## Rules

- **An answer charged to usage credits** rather than the plan fails, unless the Pi was started with
  `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS=1`.
- **The prompt cache** lasts an hour as it is, so Roam's "Keep cache warm" doesn't apply.
- **Processes:** a session's `claude` stays warm for up to five minutes, and ends with the session's worker.
- `claude` comes from the server's `PATH`, or `PI_CLAUDE_CODE_COMMAND`.

To make it the default for new sessions, in `pi.json`:

```json
{
	"kinds": {
		"pi.sessions.defaults": {
			"value": {
				"model": { "provider": { "thing": "pier.claude-code.models" }, "model": "claude-opus-5-6", "thinking": "high" }
			}
		}
	}
}
```

## Building

`npm run bundle:roam`, in pier's repository, makes the two `pi-claude-code.*.js` files the plugin needs. They aren't
committed. `scripts/roam/bundle.ts` says what it changes on the way, and why.
