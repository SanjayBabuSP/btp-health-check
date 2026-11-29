# Implementation plan — Phase 1 report envelope and shared renderers

- Date: 2026-11-29
- Author: opencode (agent)
- Status: done
- Research: `docs/02-research/2026-11-29-phase-1-report-envelope.md`

## Goal

Every command emits one versioned `Report` envelope for JSON, plus shared
SARIF and AI-chat renderers, while native text/Markdown output keeps its
current look and the typed library functions stay unchanged.

## Scope

- In scope: `src/report/`, `schema/report.v1.json`, CLI format/aliases,
  `evidence`/`next` on CF and destination checks, package exports, docs.
- Out of scope: new CF collectors, log parsing, MCP and scenario bundles.

## Steps

- [x] 1.1 Add `src/report/types.ts` with the v1 envelope.
- [x] 1.2 Add adapters for CF, destination, i18n, OData, drift, memory,
      project health and users; add `mergeReports` for `scan`.
- [x] 1.3 Fill `evidence` and `next` for CF and destination checks.
- [x] 1.4 Add `schema/report.v1.json`, ship it, export it and validate every
      adapter output with Ajv 8 (dev-only).
- [x] 1.5 Accept `--format text|json|markdown|sarif|llm` and `--output` on every
      report command; hide `--json` behind a deprecation warning on memory,
      users and scan; add SARIF to i18n, drift, destination and scan.
- [x] 1.6 Add the `llm` renderer with a 6000-character cap.
- [x] 1.7 Make CLI JSON output the envelope (`feat!:` breaking change).

## Tests

- `test/unit/report.test.ts`: schema validation for all adapters, CF
  evidence/next, i18n SARIF locations, LLM filtering/cap, schema rejection.
- `test/unit/cli-exit-codes.test.ts`: CLI JSON/SARIF/LLM envelopes and the
  `--json` deprecation warning.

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

Revert if a JSON consumer cannot validate against the schema, if text/Markdown
output changes shape, or if the envelope leaks a value that the native report
redacted.

## Outcome

All adapters and renderers shipped. CLI JSON is the v1 envelope; text and
Markdown keep the native renderers. SARIF and LLM are envelope-based; OData
keeps its existing SARIF renderer. `schema/report.v1.json` is shipped, exported
and validated in `test/unit/report.test.ts`. The `--json` alias warns once on
stderr. `snapshot`/`cf record` keep their data-specific output and `memory
watch` rejects non-text output; both are recorded as residual gaps in the
research note.
