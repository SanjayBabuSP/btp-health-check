# Research note — Phase 1 report envelope and shared renderers

- Date: 2026-11-29
- Author: opencode (agent)
- Status: confirmed
- Related plan: `docs/03-plans/2026-11-29-phase-1-report-envelope.md`

## Question

How can every command return one stable, versioned, redacted report shape
without breaking the typed library functions or the existing text/Markdown
output?

## Evidence

- Source 1: `src/cf/types.ts` `CfAssessmentReport`/`CfCheck`,
  `src/destination/types.ts` `DestinationReport`/`DestinationCheck`,
  `src/i18n/check.ts` `I18nReport`, `src/odata/diff.ts` `DiffReport`,
  `src/drift/types.ts` `DriftReport`, `src/memory/types.ts` `MemoryAnalysis`
  and `src/health/project.ts` `ProjectHealthReport` all use different status
  names and field names.
- Source 2: the CLI currently serializes the native report for `--format json`
  in every command, so consumers need one parser per tool.
- Source 3: `src/cf/render.ts` already emits SARIF for app/space and
  `src/odata/render.ts` for OData; i18n, destination, drift and scan do not.
- Source 4: Ajv 8 is available as a dev dependency and supports draft
  2020-12 (`ajv/dist/2020`), so the schema can be validated in unit tests
  without a runtime dependency.
- Source 5: release-please owns `CHANGELOG.md`; the breaking change must be
  expressed with `feat!:` / `BREAKING CHANGE:` rather than a manual edit.

## Findings

- Keep the native report functions and renderers unchanged. Add a pure
  `src/report/` output layer that maps each native report into the envelope.
  Confidence: high.
- The envelope's `findings` maps `check.status`, `severity` and
  `finding.severity` into the five stable statuses; summary counts are derived,
  never copied from tool-specific summaries. Confidence: high.
- SARIF and LLM output are safest when generated from the envelope, because
  they need one rule ID, one location shape and one ranker. Text/Markdown keep
  each tool's existing renderer. Confidence: high.
- A draft 2020-12 schema with `additionalProperties: false` on the envelope
  catches accidental field drift and keeps schemaVersion 1 stable.
  Confidence: high.
- `fromProjectHealth` maps each local check to `local.<name>` so `scan`
  findings do not collide with `app.*`, `i18n.*` or `odata.*` IDs.
  Confidence: high.

## Measurements

| Case                          | Before             | After                    | Delta          |
| ----------------------------- | ------------------ | ------------------------ | -------------- |
| `odata --format json`         | `DiffReport`       | envelope with `findings` | one schema     |
| `i18n --format sarif`         | unsupported        | SARIF with `file:line`   | CI annotations |
| `--format llm`                | unsupported        | ≤ 6000 chars             | AI-safe        |
| `--json` on memory/users/scan | silent JSON        | warning + envelope       | deprecation    |
| app/space text output         | unchanged renderer | unchanged                | none           |

## Open unknowns

- `snapshot` and `cf record` are data collectors rather than findings reports;
  they keep their current output in this phase. Evidence to resolve: whether a
  later phase needs an envelope around their payloads.
- `memory watch` is a streaming mode; it only supports text output and rejects
  `--format`/`--output`. Evidence to resolve: whether streaming LLM chunks are
  useful.
- The schema intentionally does not constrain `data`, because each command's
  normalized payload differs.

## Conclusion

The envelope belongs in an output layer, not in the existing typed functions.
It is safe to make CLI JSON output breaking with `feat!:` because text and
Markdown output remain byte-compatible. Ajv 8 is a dev-only addition and does
not affect the runtime dependency graph.
