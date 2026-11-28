# Implementation plan — CF assessment layer and correctness hardening

- Date: 2026-11-28
- Author: AI agent
- Status: done
- Research: `docs/02-research/2026-11-28-cf-assessment-and-hardening.md`

## Goal

Resolve F1–F10 and add a read-only Cloud Foundry assessment layer (`app`,
`space`, `cf record`, offline `--from`, `destination --app`, aggregated `scan`)
built on verified v3 JSON, with no new runtime dependency and no `@sap/cds`
import outside the CAP adapters.

## Scope

- In scope: F1–F10; `src/cf/` client, allow-list, preflight, evidence,
  assessment, renderers, fixture runner, recorder; refactor `src/drift/cf.ts`
  and `src/memory/analyze.ts`; CLI commands and flags; README/API/wiki updates;
  tests; engines and release metadata.
- Out of scope: publishing to npm, alias packages, GitHub Action/Azure task,
  `cf ssh --in-container` (optional §3.6, deferred), Kubernetes/Kyma,
  BTP account-level APIs, any mutating CF/BTP call.

## Steps

- [x] Step 1 — docs: research note, plan, decision record for the read-only
      allow-list.
- [x] Step 2 — `src/cf/types.ts`, `src/cf/allowlist.ts`, `src/cf/client.ts`:
      typed client with error bodies, pagination, GET-only path allow-list,
      injectable runner, fixture runner, recording runner.
- [x] Step 3 — `src/cf/preflight.ts`: `cf version` gate, `.cf/config.json`
      target/token expiry, `/v3/info` fallback, org/space GUID resolution.
- [x] Step 4 — `src/cf/evidence.ts`: collect app evidence (app, env, processes,
      stats, routes, bindings, service instances, droplet, SSH, audit events,
      deployments); collect space evidence (apps, processes, services, routes,
      destinations, quotas).
- [x] Step 5 — `src/cf/node-eol.json` and `src/cf/assess.ts`: pure checks for
      `app` and `space`, thresholds, `--env`, project cross-checks, optional
      route probe, destination proxy check.
- [x] Step 6 — `src/cf/render.ts`: text, markdown, JSON and SARIF.
- [x] Step 7 — `src/cf/record.ts` and fixture bundling; secret scan test.
- [x] Step 8 — `src/cf/destination.ts`: load destination/connectivity/XSUAA
      credentials for a deployed app through binding details.
- [x] Step 9 — refactor `src/drift/cf.ts` to the client; fix binding endpoint
      (F1), plan query (F7), add F9 fields; keep normalized snapshots
      compatible.
- [x] Step 10 — rebuild `src/memory/analyze.ts` around structured crash
      evidence and anchored logs (F3/F4/F5/F8); update CLI `memory explain` and
      `memory suggest`.
- [x] Step 11 — CLI: `app`, `space`, `cf record`, `destination --app`, aggregated
      `scan`; fix `npx` README claims (F6); add keywords and engines (F10).
- [x] Step 12 — tests: unit tests for every new check (pass/fail/edge),
      regression tests named after F1–F5, allow-list contract test over fixture
      index, no-secret test for recorded bundles.
- [x] Step 13 — docs: AI wiki architecture/ledger, API reference, README
      security/permissions/symptom table, CHANGELOG.
- [x] Step 14 — verify all commands from `AGENTS.md` §5.

## Tests

- `test/unit/cf-client.test.ts` — pagination over 3 pages, error body,
  non-allow-listed path, fixture runner, recording redaction.
- `test/unit/cf-preflight.test.ts` — CLI v7 rejected, token expiry warning,
  config target parsing, `/v3/info` fallback.
- `test/unit/cf-assess.test.ts` — every `app.*` and `space.*` check pass/fail/
  edge; `--env prod` tightening; project cross-checks; route probe.
- `test/unit/cf-record.test.ts` — bundle contains no JWT, PEM, client secret or
  URL credentials; fixture runner replays the bundle.
- `test/unit/memory.test.ts` — F3 GUID `137`/`room` regressions, F4 remote
  command/NODE_OPTIONS, F5 exit 134 vs 137, F8 observed peak suggestion.
- `test/unit/drift.test.ts` — F1 corrected binding path, F7 plan fields, F9
  snapshot fields.
- `test/unit/cf-allowlist.test.ts` — every fixture request path matches the
  allow-list.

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

- Revert if any assessment path can mutate CF (patch/POST/DELETE/`cf ssh`
  without an explicit opt-in flag).
- Revert if a recorded bundle contains a secret value.
- Revert if the existing drift snapshot contract breaks without a version bump.
- Revert if unit coverage falls below the current thresholds.

## Outcome

Shipped:

- `src/cf/` with the GET-only allow-list, error/pagination-aware client,
  preflight, app/space evidence, pure assessments, text/JSON/Markdown/SARIF
  renderers, redacted record/replay and `destination --app` credentials.
- F1–F10: corrected binding endpoint, v3 error handling and pagination,
  structured crash classification (137 container OOM vs 134 V8 heap OOM),
  remote heap evidence instead of CLI `execArgv`, `fields[service_plan]`,
  snapshot runtime fields, README `npx` guidance and Node.js `>=22`.
- CI matrix is Node 22/24 (Node 20 is EOL and `@cap-js/cds-test` requires
  Node >=22).
- `memory suggest` uses the peak from process stats with the documented 30%
  container headroom / 75% old-space rule.
- Unit tests: 149 passing, including named F3/F4/F5/F8 regressions, client
  pagination/error/allow-list tests, preflight tests, every app/space check
  pass/fail/edge, `destination --app` credentials and a recorded-bundle
  no-secret/allow-list contract test.
- Docs: CF assessment reference with stable anchors, read-only decision record,
  API reference, README security/permissions/symptom table and the AI wiki
  ledger.

Deferred with reason:

- Alias packages (§4.2): npm name availability and a second package surface
  should follow the first release; the README now uses `npx -p`.
- GitHub Action and Azure DevOps task (§4.2): adoption work after 0.2.0.
- `destination --in-container` (§3.6): optional `cf ssh` path; must stay
  opt-in and is not needed for the read-only assessment.
- Kubernetes/Kyma: explicitly out of scope in the brief.
- Actual npm publish and GIF: maintainer actions in
  `docs/05-reference/RELEASE.md`.
