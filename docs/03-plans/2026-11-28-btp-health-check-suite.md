# Implementation plan — all-in-one BTP/CAP diagnostic suite

- Date: 2026-11-28
- Author: opencode agent
- Status: done
- Research: `docs/02-research/2026-11-28-btp-health-check-suite.md`

## Goal

Ship `btp-health-check` as one publishable npm package whose CLI, library and
CAP plugin find common BTP/CAP/CF application errors across OData contracts,
destinations, memory limits, environment drift, i18n bundles and mocked users.

## Scope

- In scope:
  - `odata-contract-diff`: EDMX V2/V4 parser, breaking/risky/compatible rules,
    text/JSON/Markdown/SARIF output.
  - `btp-health-check`: Destination service check chain, JWT inspection,
    `authTokens` errors, connectivity checks, opt-in probe, redaction.
  - `cf-node-memory-guard`: cgroup/MEMORY_LIMIT detection, sampler, report,
    recommendations, `cf app`/`cf events` explanation.
  - `cf-env-drift`: normalized CF snapshots, live `cf curl` collection,
    comparison rules, text/JSON/Markdown/HTML output.
  - `cds-i18n-check`: CDS/UI5/manifest key extraction, properties/CSV bundles,
    missing/unused/duplicate/extra findings, CI exit codes.
  - `cds-dev-users`: dev-only CAP middleware, `/-/users`, `/-/logout`,
    cookie-to-Basic mapping, `/-/btp-health-check` project report.
- Out of scope: writing to BTP/CF, storing tokens, replacing Cloud SDK,
  write probes, publishing, committing.

## Steps

- [x] Step 1 — `package.json`, `src/meta.ts`, `src/config.ts`, `src/types.ts`,
      `src/utils.ts`: identity, bin aliases, dependencies, typed config and shared
      helpers (redaction, globs, formatting).
- [x] Step 2 — `src/odata/*`: EDMX parser, contract diff rules, renderers.
- [x] Step 3 — `src/destination/*`: binding sources, JWT decode, knowledge base,
      check chain, renderer.
- [x] Step 4 — `src/memory/*`: cgroup/limit detection, sampler, analyzers,
      explain/suggest renderers.
- [x] Step 5 — `src/drift/*`: snapshot model, `cf curl` collector, comparator,
      expected-difference rules, renderers.
- [x] Step 6 — `src/i18n/*`: properties/CSV parser, source scanner, checker,
      renderers.
- [x] Step 7 — `src/dev-users/*`, `src/health/*`, `src/cds-plugin.ts`,
      `src/index.ts`: dev middleware, health endpoint and CAP bootstrap wiring.
- [x] Step 8 — `src/cli.ts`, `src/main.ts`: command surface, aliases, programmatic
      exports.
- [x] Step 9 — `test/app/*`, `test/unit/*`, `test/integration/*`: fixtures, unit
      coverage and real CAP server tests.
- [x] Step 10 — `scripts/verify-package.mjs`, README, docs tree, AI wiki and
      change ledger.

## Tests

- Unit: OData diff rules and renderers; destination checks with mocked fetch;
  JWT expiry/audience; redaction; cgroup parsing and recommendations; drift
  comparison and rule matching; i18n extraction; dev-user middleware; config.
- Integration: CAP server auto-loads the plugin, `/-/users` lists mocked users,
  selection cookie changes the identity seen by an OData request, `/-/logout`
  forces anonymous, `/-/btp-health-check` returns a project report.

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

Revert if the CAP plugin can activate user switching in a production profile,
if any tool writes credentials to disk/logs, or if the CLI imports `@sap/cds`
and therefore fails outside a CAP project.

## Outcome

Implemented the six-tool suite in one package:

- OData V2/V4 parser and breaking/risky/compatible diff with text, JSON,
  Markdown and SARIF output.
- Destination binding sources, JWT inspection, knowledge base, check chain,
  `authTokens` surfacing, connectivity checks and opt-in read-only probe.
- cgroup v1/v2 and CF limit detection, runtime sampler, `cf app`/`cf events`
  analysis and V8/container recommendations.
- Redacted CF snapshots collected through `cf curl`, drift comparison with
  expected-difference rules and text/JSON/Markdown/HTML reports.
- `.properties`/CSV bundle parsing, CDS/UI5/manifest reference scanning and
  missing/unused/duplicate/extra/empty findings.
- Development-only CAP user switcher and `/-/btp-health-check` project report.
- CLI bin aliases, typed public API, optional `@sap/cds` peer, redaction and
  offline modes.

Verification: unit tests (99), integration tests (7), lint, formatting, build,
coverage and package checks all pass. Follow-ups: validate the destination
knowledge base against real BTP error strings and add a GitHub Action wrapper
for the OData diff.
