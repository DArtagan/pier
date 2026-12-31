# Changelog

## [0.11.0](https://github.com/DArtagan/pier/compare/v0.10.0...v0.11.0) (2026-12-31)


### Features

* **roam:** `pier roam`, the terminal client on Pi Roam ([b258989](https://github.com/DArtagan/pier/commit/b2589892a5114ecb0b5c5d7daf3c3c18dd69bd16))
* **roam:** Claude in Pi Roam through pi-claude-code, as a plugin ([#42](https://github.com/DArtagan/pier/issues/42)) ([757e58d](https://github.com/DArtagan/pier/commit/757e58d22e67fa7414b96d2c6db50487fd2dae13))


### Bug Fixes

* a conversation whose directory is gone, as after a worktree is removed, says so instead of hanging ([b258989](https://github.com/DArtagan/pier/commit/b2589892a5114ecb0b5c5d7daf3c3c18dd69bd16))
* the daemon no longer refuses to start when pi cuts short its question for Claude Code's models ([b258989](https://github.com/DArtagan/pier/commit/b2589892a5114ecb0b5c5d7daf3c3c18dd69bd16))
* **tui:** a message that couldn't be sent goes back into the editor ([b258989](https://github.com/DArtagan/pier/commit/b2589892a5114ecb0b5c5d7daf3c3c18dd69bd16))

## [0.10.0](https://github.com/DArtagan/pier/compare/v0.9.1...v0.10.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* **tui:** ← on an empty editor is the one key for the resume dialogue; Ctrl+R removed ([#39](https://github.com/DArtagan/pier/issues/39))
* **config:** PIER_MODEL, PIER_THINKING, PIER_SKILLS and PIER_MAX_TURNS are no longer read; set model, thinking, skills and tools.maxTurns in config.yaml.
* **environment:** run tool calls with the environment contract's variables only: the login shell's listed ones, the project's direnv, the configuration's, and pier's identity, never a pane's
a pane's environment (an export, a nix shell, an ssh-agent) no longer reaches tools; put it in the project's .envrc or the configuration's tools.variables. Clients and daemons of 0.9.1 and before refuse this one's (protocol 8).

### Features

* a limit of tool rounds per run (PIER_MAX_TURNS), and crash-ended tasks logged by conversation ([a759ba6](https://github.com/DArtagan/pier/commit/a759ba662024c4e260e25c1a62a20058551ccc34))
* Claude Opus 5.6 by default, from the models Claude Code offers at startup ([1114229](https://github.com/DArtagan/pier/commit/1114229a501c133af0e6492105c4e8ad836a379f))
* **config:** read the daemon's configuration from config.yaml, JSON in YAML's syntax, checked against a published schema; variables say only where it is ([5ad655b](https://github.com/DArtagan/pier/commit/5ad655b1e3d12d250235117a2b047f7c0aef5323))
* **credentials:** let tools push to GitHub with a token made for agents, and SSH through an ssh-agent of the daemon's, restricted to its hosts; granted values redacted from tool output ([5ad655b](https://github.com/DArtagan/pier/commit/5ad655b1e3d12d250235117a2b047f7c0aef5323))
* **environment:** allow a new git worktree's .envrc when another worktree of the same repository allows the same file ([5ad655b](https://github.com/DArtagan/pier/commit/5ad655b1e3d12d250235117a2b047f7c0aef5323))
* **environment:** read the login shell as a terminal starts it, interactive first, as p4's pi.shell-env does ([5ad655b](https://github.com/DArtagan/pier/commit/5ad655b1e3d12d250235117a2b047f7c0aef5323))
* **environment:** run tool calls with the environment contract's variables only: the login shell's listed ones, the project's direnv, the configuration's, and pier's identity, never a pane's ([5ad655b](https://github.com/DArtagan/pier/commit/5ad655b1e3d12d250235117a2b047f7c0aef5323))
* **prompt:** AGENTS.md files in pi's own format, as p4 has them ([a759ba6](https://github.com/DArtagan/pier/commit/a759ba662024c4e260e25c1a62a20058551ccc34))
* run on pi 1.12.0 ([1114229](https://github.com/DArtagan/pier/commit/1114229a501c133af0e6492105c4e8ad836a379f))
* run on pi 1.9.0; /model shows and searches a model's label, and ranks by its rank, as pi does ([a759ba6](https://github.com/DArtagan/pier/commit/a759ba662024c4e260e25c1a62a20058551ccc34))
* **tui:** ← on an empty editor is the one key for the resume dialogue; Ctrl+R removed ([#39](https://github.com/DArtagan/pier/issues/39)) ([6bc9b4b](https://github.com/DArtagan/pier/commit/6bc9b4b7245d5b3dce108c4ef5a44fd9e9dde2ca))


### Bug Fixes

* **deps:** pi-claude-code at 53f46bb: replayed turns keep their thinking, and a stabler prompt-cache prefix ([1114229](https://github.com/DArtagan/pier/commit/1114229a501c133af0e6492105c4e8ad836a379f))
* **deps:** ws 8.23.2, for two remote denial-of-service fixes ([a759ba6](https://github.com/DArtagan/pier/commit/a759ba662024c4e260e25c1a62a20058551ccc34))
* **deps:** ws 8.23.4, for two remote denial-of-service fixes; yaml 2.9.1 ([1114229](https://github.com/DArtagan/pier/commit/1114229a501c133af0e6492105c4e8ad836a379f))
* **store:** copy the store before a Durable release raises a document's version ([a759ba6](https://github.com/DArtagan/pier/commit/a759ba662024c4e260e25c1a62a20058551ccc34))
* **tui:** show a tool's diagnostics as plain lines, not Durable's &lt;harness&gt; block ([a759ba6](https://github.com/DArtagan/pier/commit/a759ba662024c4e260e25c1a62a20058551ccc34))
* **tui:** thinking levels described without token counts, as pi 1.11.0 does ([1114229](https://github.com/DArtagan/pier/commit/1114229a501c133af0e6492105c4e8ad836a379f))

## [0.9.1](https://github.com/DArtagan/pier/compare/v0.9.0...v0.9.1) (2026-12-09)


### Bug Fixes

* **tui:** the resume dialogue counts what isn't done, lines names up, and goes back past done ([#34](https://github.com/DArtagan/pier/issues/34)) ([ec0075c](https://github.com/DArtagan/pier/commit/ec0075c64fea3ff9ddeaa6ceca450f3087af15bb))

## [0.9.0](https://github.com/DArtagan/pier/compare/v0.8.0...v0.9.0) (2026-12-09)


### Features

* /done, and a conversation_done tool for the model; a message sent in a done conversation reopens it ([b62c40b](https://github.com/DArtagan/pier/commit/b62c40bd60c81ff1db87b2a35fe5c3e9f4531e37))
* /name, and a conversation_name tool for the model to name a conversation after its work ([b62c40b](https://github.com/DArtagan/pier/commit/b62c40bd60c81ff1db87b2a35fe5c3e9f4531e37))
* conversation states (waiting, working, blocked, done), from read marks as p4's, shown in /resume, pier list and the footer ([b62c40b](https://github.com/DArtagan/pier/commit/b62c40bd60c81ff1db87b2a35fe5c3e9f4531e37))
* the pane's title, the bell, and the tmux pane option [@pier-conversation](https://github.com/pier-conversation) for window names ([b62c40b](https://github.com/DArtagan/pier/commit/b62c40bd60c81ff1db87b2a35fe5c3e9f4531e37))
* the resume dialogue grouped by state, forks under their parent, opening on the previous conversation, by Ctrl+R or ← on an empty editor ([b62c40b](https://github.com/DArtagan/pier/commit/b62c40bd60c81ff1db87b2a35fe5c3e9f4531e37))

## [0.8.0](https://github.com/DArtagan/pier/compare/v0.7.0...v0.8.0) (2026-12-06)


### ⚠ BREAKING CHANGES

* **tui:** /quit no longer stops the run before leaving, /exit no longer waits for it, and /detach is gone.

### Features

* copy the store before an upgrade, and `pier restore` to go back ([89d7741](https://github.com/DArtagan/pier/commit/89d7741e4514ff4869be80911a18812d5e7fc76d))
* leave empty conversations out of lists, and start new ones in them ([#28](https://github.com/DArtagan/pier/issues/28)) ([1fb1958](https://github.com/DArtagan/pier/commit/1fb195873993d0877cbd221506a3d117f0b57461))
* run on pi 1.7.0 ([37d3b9c](https://github.com/DArtagan/pier/commit/37d3b9c4507846aef6c1c2a11c8fe71c9f944879))
* run on pi 1.8.0, whose Durable store can't be opened by pier at 1.7.0 after ([1cb862d](https://github.com/DArtagan/pier/commit/1cb862d732d9167ff7c740fe60602ad8cef5b728))
* **tui:** Ctrl+Z suspends the client to the shell, as pi's does ([#27](https://github.com/DArtagan/pier/issues/27)) ([567406e](https://github.com/DArtagan/pier/commit/567406eaae6e5851d20eaa96650789f7cde3afdd))
* **tui:** Esc stops a run, /quit and /exit leave; /detach removed ([#26](https://github.com/DArtagan/pier/issues/26)) ([ef250a4](https://github.com/DArtagan/pier/commit/ef250a417511fde1aeebdfa20ae3d6bf8de53e82))


### Bug Fixes

* **daemon:** a daemon that finds another running leaves the store unmigrated ([89d7741](https://github.com/DArtagan/pier/commit/89d7741e4514ff4869be80911a18812d5e7fc76d))
* **tui:** Alt+Enter takes the menu's pick, and runs a command, as Enter does, instead of queuing the text ([37d3b9c](https://github.com/DArtagan/pier/commit/37d3b9c4507846aef6c1c2a11c8fe71c9f944879))

## [0.7.0](https://github.com/DArtagan/pier/compare/v0.6.0...v0.7.0) (2026-11-24)


### Features

* run on pi 1.6.0, letting Durable release provider resources when the daemon closes ([20e3270](https://github.com/DArtagan/pier/commit/20e32701a1c521b5d4a75abe76cf9b9437fd58d4))
* **tui:** show when Durable has blocked a conversation's task: why, what would run it, and that Esc gives it up ([20e3270](https://github.com/DArtagan/pier/commit/20e32701a1c521b5d4a75abe76cf9b9437fd58d4))

## [0.6.0](https://github.com/DArtagan/pier/compare/v0.5.0...v0.6.0) (2026-11-17)


### Features

* **skills:** offer PIER_SKILLS' skill directories and each project's own, in one skills extension ([#19](https://github.com/DArtagan/pier/issues/19)) ([20bf983](https://github.com/DArtagan/pier/commit/20bf983e9f96d5dd3cd2e8b5a857fe1762381907))


### Bug Fixes

* **client:** a message from the daemon that isn't pier's closes the connection instead of crashing the client ([46c154b](https://github.com/DArtagan/pier/commit/46c154bb4b93f5ee6b6f80eab781ee00a6a56ad8))
* **daemon:** check every request against the protocol's schemas, and answer one that isn't valid with where and why ([46c154b](https://github.com/DArtagan/pier/commit/46c154bb4b93f5ee6b6f80eab781ee00a6a56ad8))
* **daemon:** refuse to start with a model it can't run, a PIER_MODEL that isn't provider/model, or a PIER_THINKING that isn't pi's ([46c154b](https://github.com/DArtagan/pier/commit/46c154bb4b93f5ee6b6f80eab781ee00a6a56ad8))

## [0.5.0](https://github.com/DArtagan/pier/compare/v0.4.0...v0.5.0) (2026-11-17)


### Features

* **tui:** Alt+Up takes queued messages back into the editor, as in pi ([64316e3](https://github.com/DArtagan/pier/commit/64316e36aa140422813c2f4519de5fe0d9d64bb2))
* **tui:** pi's command menu, with pickers for /model, /thinking, /resume, /fork and /tree ([64316e3](https://github.com/DArtagan/pier/commit/64316e36aa140422813c2f4519de5fe0d9d64bb2))
* **tui:** Up recalls a conversation's earlier messages, from every session, as in pi ([64316e3](https://github.com/DArtagan/pier/commit/64316e36aa140422813c2f4519de5fe0d9d64bb2))


### Bug Fixes

* **tui:** the client's own lines scroll away with the transcript instead of staying above the editor ([64316e3](https://github.com/DArtagan/pier/commit/64316e36aa140422813c2f4519de5fe0d9d64bb2))

## [0.4.0](https://github.com/DArtagan/pier/compare/v0.3.0...v0.4.0) (2026-11-17)


### Features

* **tui:** pi's colors for the footer and the editor's lines, and the plan's room left in green ([7d7aa30](https://github.com/DArtagan/pier/commit/7d7aa3087912e8ff7c71b34a6b2f84b51b754967))
* **tui:** pi's working line in the editor's border, and a line after each run counting its turns and time ([7d7aa30](https://github.com/DArtagan/pier/commit/7d7aa3087912e8ff7c71b34a6b2f84b51b754967))
* **tui:** the terminal's own cursor in the editor, from pi's showHardwareCursor, so an unfocused pane shows none ([7d7aa30](https://github.com/DArtagan/pier/commit/7d7aa3087912e8ff7c71b34a6b2f84b51b754967))

## [0.3.0](https://github.com/DArtagan/pier/compare/v0.2.0...v0.3.0) (2026-11-17)


### Features

* **tui:** a footer as pi's, with token totals, cost, the context gauge and the Claude plan's windows ([f8180bb](https://github.com/DArtagan/pier/commit/f8180bb1a6fbdaccd739a90f258a12f761ff1e5d))
* **tui:** Ctrl+Up and Ctrl+Down jump between your messages in fullscreen ([e46fdec](https://github.com/DArtagan/pier/commit/e46fdec5195dabe457e81a1f0d45c051660ac5c6))
* **tui:** draw answers, thinking, user messages and summaries with pi's components, with Ctrl+T to hide thinking ([f8180bb](https://github.com/DArtagan/pier/commit/f8180bb1a6fbdaccd739a90f258a12f761ff1e5d))
* **tui:** draw tool calls as pi does, edits as diffs, with Ctrl+O to expand them ([f8180bb](https://github.com/DArtagan/pier/commit/f8180bb1a6fbdaccd739a90f258a12f761ff1e5d))
* **tui:** leaving fullscreen prints the transcript into the terminal's scrollback ([e46fdec](https://github.com/DArtagan/pier/commit/e46fdec5195dabe457e81a1f0d45c051660ac5c6))
* **tui:** reconnect after the daemon restarts, resuming the transcript where it left off ([fc28809](https://github.com/DArtagan/pier/commit/fc2880943239e221c6eb6264daae34a6f05cbdc3))
* **tui:** run fullscreen by default, as pi does, with scrolling, search, and copying a mouse selection; --tui-mode regular keeps the terminal's scrollback ([e46fdec](https://github.com/DArtagan/pier/commit/e46fdec5195dabe457e81a1f0d45c051660ac5c6))
* **tui:** tool blocks in pi's colors, from the terminal's own, as pi asks for them ([f8180bb](https://github.com/DArtagan/pier/commit/f8180bb1a6fbdaccd739a90f258a12f761ff1e5d))


### Bug Fixes

* a failed attach, such as /resume of a number that isn't there, no longer leaves the pane on a frozen view ([fc28809](https://github.com/DArtagan/pier/commit/fc2880943239e221c6eb6264daae34a6f05cbdc3))
* **client:** a request on a closed connection fails at once instead of never settling ([fc28809](https://github.com/DArtagan/pier/commit/fc2880943239e221c6eb6264daae34a6f05cbdc3))
* **tui:** fill the gaps a long outage leaves, and page /earlier past its first page ([f8180bb](https://github.com/DArtagan/pier/commit/f8180bb1a6fbdaccd739a90f258a12f761ff1e5d))

## [0.2.0](https://github.com/DArtagan/pier/compare/v0.1.0...v0.2.0) (2026-11-16)


### ⚠ BREAKING CHANGES

* src/bridge/ is gone; createPrompt() returns the extension itself.

### Features

* add Earendil's pi-claude-code as a provider, and gate it like the bridge ([dd44453](https://github.com/DArtagan/pier/commit/dd44453f3fb584c1edc45f22316b43eae6c6c74e))
* talk to Claude through pi-claude-code only, and drop pi-claude-bridge ([f4d1b46](https://github.com/DArtagan/pier/commit/f4d1b467abffd8b76460796093a0b4ee17d759a0))
* the thin slice: a daemon on a Unix socket, and a terminal client ([4e9765d](https://github.com/DArtagan/pier/commit/4e9765d4cc69cf44c54328e0867651e8df05ed01))


### Bug Fixes

* number conversations [#1](https://github.com/DArtagan/pier/issues/1), [#2](https://github.com/DArtagan/pier/issues/2), ... instead of showing Durable's ids ([07f710d](https://github.com/DArtagan/pier/commit/07f710df893acb628ff49b4f6140ebf00882f859))
* run Claude Code in each conversation's directory ([aa67581](https://github.com/DArtagan/pier/commit/aa67581cd16ccb276ace917e38971444aa1e7b3c))

## 0.1.0 (2026-11-03)


### Features

* run pi-claude-bridge on a Pi Durable Harness, through a shim ([01c99dd](https://github.com/DArtagan/pier/commit/01c99dd55aaa68bbeb98d0e7b4f244ded232f48f))


### Bug Fixes

* **shim:** end the bridge's signal when a run ends, so Esc mid-tool closes Claude Code ([16dae4c](https://github.com/DArtagan/pier/commit/16dae4c1e98f48334dcac92ccdfc4bec40e28da0))
