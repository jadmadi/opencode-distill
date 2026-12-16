# Changelog

Notable changes to opencode-distill. Versions use CalVer (YYYY.MM.MICRO).

## 2026.12.0

- Create artifact files atomically with exclusive create so concurrent apply
  calls cannot both report written or overwrite an artifact.
- Use `ctx.experimental.generate.text` for the analysis call.
- Update docs for OpenCode 2.5.1 and the current session list API.
- Add a Tear model test for concurrent artifact applies.
- Verified against OpenCode 2.5.1.

## 2026.10.1

- Verified against OpenCode 2.1.4. No behavior change.

## 2026.10.0

- Use `Plugin.define` from the host `@opencode/plugin` module.
- Test against OpenCode 2.1.3.

## 2026.9.0

- Adopted CalVer. Supersedes the 0.1.2 release.

