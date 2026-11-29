# Implementation plan — Phase 3 structured logs, timeline and doctor

- Date: 2026-11-29
- Author: opencode (agent)
- Status: done
- Research: `docs/02-research/2026-11-29-phase-3-debugging-aids.md`

## Goal

Turn recent logs into structured, classified evidence, merge all events into a
timeline, and provide a one-shot `doctor <app>` that ranks root-cause
candidates and supports `--format llm`.

## Scope

- In scope: `src/logs/parse.ts`, `src/logs/classify.ts`, `src/logs/rtr.ts`,
  `src/cf/timeline.ts`, inspector `timeline`/`doctor`, CLI commands, tests and
  docs.
- Out of scope: new CF endpoints, write actions, Phase 4 checks and Phase 6
  MCP.

## Steps

- [x] 3.1 Add the structured log parser and refactor `cf logs` to use it.
- [x] 3.2 Add RTR access-log parsing and the 5xx/slow/auth findings.
- [x] 3.3 Add the declarative classifier rule table and integrate it with
      `cf logs`; keep `logs.errors` as the fallback.
- [x] 3.4 Add `createTimeline` and `cf timeline <app>` with `--since`.
- [x] 3.5 Add `doctor <app>` with ranked `rootCauseCandidates`, confidence,
      supporting finding IDs, timeline and `--format llm`.
- [x] Document every new finding ID in `CF_ASSESSMENT.md`.

## Tests

- Parser tests for every source type and unparseable lines.
- RTR tests with real-shaped 5xx, slow, 401/403 lines.
- Classifier positive and negative cases for every rule.
- Timeline ordering and change-before-crash tests.
- Doctor tests on the inspector fixture with expected top candidate and schema
  validation.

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

Revert if a log line can leak a secret, if timeline ordering is unstable, or if
doctor calls a non-GET endpoint or probes a destination without opt-in.

## Outcome

Structured parsing, RTR analysis, the declarative classifier, timeline and
doctor all shipped. `cf logs` now shares the parser/classifier, `cf timeline`
supports `--since`, and `doctor` returns ranked root causes with `--format llm`.
All new IDs are documented with anchors in `CF_ASSESSMENT.md`.

Residual gaps: Gorouter response-time position is heuristic across platform
versions; `doctor` destination discovery is best effort and never probes. Full
verification passed, including coverage and `check:package`.
