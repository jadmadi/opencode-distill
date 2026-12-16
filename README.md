# opencode-distill

An OpenCode V2 plugin that finds repeated multi-step workflows in session
history and proposes reusable artifacts: a skill, a command, or a subagent.

## OpenCode

This plugin runs on OpenCode. New accounts through my referral link get $5 in
usage credits, and I get $5 too:

https://opencode.ai/go?ref=N9H3ZEP22A

## Install

```sh
mkdir -p ~/.config/opencode/plugins
curl -fsSL \
  https://raw.githubusercontent.com/jadmadi/opencode-distill/main/distill.ts \
  -o ~/.config/opencode/plugins/distill.ts
```

For one project, put it in `.opencode/plugins/`. Tested against OpenCode v2.5.1.

To pin a release, replace `main` in the URL with a tag such as `v2026.12.0`.

## Use

| Command                    | Effect                                        |
| -------------------------- | --------------------------------------------- |
| `/distill`                 | Analyze the current session                   |
| `/distill <sessionID> ...` | Analyze named sessions                        |
| `/distill list`            | Show the last proposal                        |
| `/distill apply <n>`       | Write the candidate numbered `n`              |

The command prints the candidates and their confidence. Nothing is written until
`apply`. A candidate whose target file already exists is reported as a duplicate.

## Where files go

Artifacts are created exclusively, so a concurrent apply reports a duplicate
instead of overwriting the file.

Approved artifacts are written under `DISTILL_ROOT`, or `~/.config/opencode/` by
default:

```text
skills/<name>/SKILL.md
commands/<name>.md
agents/<name>.md
```

## Model

The analysis uses the session's model. Some providers do not support transient
generation: OpenCode Go returned `Request is missing x-opencode-session` in
testing. Set `DISTILL_MODEL` to a working model, for example
`DISTILL_MODEL=deepseek/deepseek-flash`.

## Tests

```sh
bun test
aube run test:tear
```

## Attribution

Inspired by MiMoCode's `/distill`. See `NOTICE`.

## License

AGPL-3.0-only. Copyright (C) 2026 Jad Madi.