# Implementation plan — Phase 0 correctness and safety fixes

- Date: 2026-11-29
- Author: opencode (agent)
- Status: done
- Research: `docs/02-research/2026-11-29-phase-0-safety-fixes.md`

## Goal

Make redaction lossless for evidence, enforce the non-`curl` CLI allow-list in
code, validate resource names, separate usage errors from findings, remove the
self-named alias and replace knowledge-base root links with specific anchors.

## Scope

- In scope: `src/utils.ts`, `src/cf/allowlist.ts`, `src/cf/client.ts`,
  `src/cf/fixtures.ts`, `src/cli.ts`, `src/destination/knowledge.ts`,
  `docs/05-reference/CF_ASSESSMENT.md`, README and wiki.
- Out of scope: the v1 report envelope, new CF collectors and MCP (later
  phases).

## Steps

- [x] 0.1 Redact opaque `Bearer`/`Basic`/`x-api-key` values in `redactText`.
- [x] 0.2 Extend `SECRET_PATTERN` for hyphenated keys, `sas`,
      `connection_string`, `pwd` and the key suffix.
- [x] 0.3 Replace embedded JWT/PEM tokens with a hashed marker; keep
      whole-value redaction only for values that are entirely a JWT/PEM.
- [x] 0.4 Add `assertAllowedCliArgs(args)` and call it from `cfCliRunner`,
      `tryRunner` and the recording runner.
- [x] 0.5 Add `assertValidResourceName` and reject unsafe app/space names in
      the CLI and the CF runner.
- [x] 0.6 Exit code `0`/`1`/`2` in `run()`, `parseAsync().catch` and Commander
      `exitOverride`; document in README.
- [x] 0.7 Remove the `btp-health-check` alias from the `destination` command;
      rename the tool in README and the wiki table.
- [x] 0.8 Deep-link all knowledge-base entries to owned
      `CF_ASSESSMENT.md` anchors; add the anchors.
- [x] 0.9 Remove the ineffective `app --no-logs` flag.

## Tests

- `test/unit/utils.test.ts`: bearer/basic/api-key redaction, hyphenated secret
  names, key-suffix positives/negatives, embedded JWT evidence retention.
- `test/unit/cf-client.test.ts`: allowed CLI arguments, rejected traversal,
  flags and unsafe app names.
- `test/unit/cli-exit-codes.test.ts`: spawn `dist/cli.js` and assert `0`, `1`
  and `2`.
- `test/unit/destination.test.ts`: knowledge entries have specific anchors.

## Verification

```bash
npm run format:check
npm run lint
npm run build
npm run test:unit
npm run test:integration
npm run test:coverage
npm run check:package
```

## Rollback

Revert if any non-GET/non-allow-listed command can still be issued, if any
secret-shaped value appears unredacted, or if `check:package` fails.

## Outcome

All nine Phase 0 items shipped. Redaction now preserves evidence while hiding
opaque credentials and embedded JWTs/PEM; secret-name matching covers the
hyphenated and suffix cases; the CF CLI argument allow-list and name validation
are enforced in every runner; exit codes `0`/`1`/`2` are separated and tested by
spawning `dist/cli.js`; the self-named destination alias and the ineffective
`app --no-logs` flag are gone; knowledge entries link to three new owned
anchors in `CF_ASSESSMENT.md`.

Residual gap: the exact CF app-name grammar is not replicated; the guard only
rejects a leading `-`, whitespace and control characters. All seven verification
commands passed, including `check:package` (101 KB packed) and the existing
integration suite.
