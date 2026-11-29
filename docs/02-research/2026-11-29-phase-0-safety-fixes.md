# Research note — Phase 0 correctness and safety fixes

- Date: 2026-11-29
- Author: opencode (agent)
- Status: confirmed
- Related plan: `docs/03-plans/2026-11-29-phase-0-safety-fixes.md`

## Question

Which redaction, CLI allow-list and exit-code gaps exist in
`btp-health-check@0.3.1` (commit `adb65ed`), and how do we close them without
weakening the read-only and secret-safe guarantees (G1–G3, G7)?

## Evidence

- Source 1: `src/utils.ts` — `redactText` returns the whole input when a JWT or
  PEM is present, and has no `Bearer`, `Basic` or `x-api-key` pattern.
  `SECRET_PATTERN` has no hyphenated `api-key`, `sas`, `connection_string`,
  `pwd` or key-suffix handling.
- Source 2: `src/cf/client.ts` — `cfCliRunner` passes any argument array to
  `execFileSync('cf', …)`. `src/cli.ts` `tryRunner` does the same for
  `['logs', app, '--recent']`.
- Source 3: `src/cf/fixtures.ts` — the recording runner rejects non-`curl`
  commands itself, but it does not share the same name validation as the live
  runner.
- Source 4: `src/cli.ts` — `run()` and the top-level `parseAsync().catch` both
  set exit code `1`, so usage/environment errors and findings are ambiguous.
  Commander's default exit code for an unknown flag is also `1`.
- Source 5: `src/destination/knowledge.ts` — 21 entries, all `docs` values are
  the generic `https://cap.cloud.sap/docs/` root.
- Source 6: reproduced locally with `node -e` against `dist/utils.js`:
  `redactText('Authorization: Bearer abc123opaqueTOKENvalue')` is unchanged;
  `redactText('POST /x status 401 invalid_client jwt eyJ…')` loses the
  `401 invalid_client` evidence; `isSecretName('x-api-key')` is `false`.

## Findings

- A single pass that first replaces embedded JWTs/PEM with a hashed marker and
  then replaces credential-shaped assignments preserves evidence while keeping
  the value non-reversible. Confidence: high.
- A bearer/basic/api-key pattern must require a plausible token length (8+)
  and must skip the existing marker so repeated redaction is idempotent.
  Confidence: high.
- `cf` invocations can be constrained to exactly `version`, `curl <allow-listed
path>` and `logs <safe-app> --recent`. App names starting with `-`, or
  containing whitespace/control characters, must be rejected before argument
  parsing; `execFileSync` does not invoke a shell, but `cf` itself can interpret
  `--help` as a flag. Confidence: high.
- Exit code `2` must be set by `run()` for every thrown error, and by the
  top-level parser catch for Commander usage errors. Help/version must still
  exit `0`. Confidence: high.
- Deep links can safely target anchors we own in
  `docs/05-reference/CF_ASSESSMENT.md` when an official URL is not certain.
  This satisfies "no guessed URLs" and keeps the links drift-free.
  Confidence: high.

## Measurements

| Case                                 | Observed before                 | Expected after          | Delta           |
| ------------------------------------ | ------------------------------- | ----------------------- | --------------- |
| `Bearer abc123opaqueTOKENvalue`      | unchanged                       | `Bearer ‹redacted›`     | token hidden    |
| `Basic dXNlcjpwYXNz`                 | unchanged                       | `Basic ‹redacted›`      | token hidden    |
| `x-api-key: abc123`                  | unchanged                       | `x-api-key: ‹redacted›` | key hidden      |
| line with JWT + `401 invalid_client` | whole line replaced             | line kept, JWT hashed   | evidence kept   |
| `isSecretName('x-api-key')`          | `false`                         | `true`                  | hyphen covered  |
| `cf logs --help --recent`            | reachable via app name `--help` | rejected before spawn   | G2 enforced     |
| unknown flag                         | exit `1`                        | exit `2`                | usage separated |

## Open unknowns

- `cf logs` accepts app names with unusual but legal characters; the guard only
  rejects a leading `-`, whitespace and control characters, not the full CF
  naming grammar. Evidence to resolve: the CF v3 app-name validation rules.
- Commander may emit its own error text before `exitOverride` is applied; the
  test asserts the exit code, not the exact wording.

## Conclusion

All Phase 0 fixes are local and safe to implement without new dependencies. The
only intentional behaviour change for consumers is the separation of exit code
`2` from `1` and the removal of the `destination` command's self-named alias.
