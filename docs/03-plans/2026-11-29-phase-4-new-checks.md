# Implementation plan — Phase 4 new BTP failure checks

- Date: 2026-11-29
- Author: opencode (agent)
- Status: done
- Research: `docs/02-research/2026-11-29-phase-4-new-checks.md`

## Goal

Add the highest-value missing checks for staging, tasks, CPU, log rate,
sidecars, readiness, recent changes, security groups, blue-green headroom and
local XS/MTA/Node configuration.

## Scope

- In scope: `src/cf/assess.ts`, `src/cf/evidence.ts`, `src/cf/types.ts`,
  `src/local/xs.ts`, `src/health/project.ts`, `src/health/readiness.ts`,
  config/plugin wiring, tests and docs.
- Out of scope: a YAML parser, a full CSN annotation walker, and remote binding
  probes in the readiness endpoint.

## Steps

- [x] Extend app/space evidence with builds, tasks, sidecars, all audit events
      and security groups.
- [x] Add `app.staging`, `app.tasks`, `app.cpu`, `app.log-rate`,
      `app.sidecars`, `app.readiness` and `app.recent-change`.
- [x] Add `space.security-groups` and `space.blue-green-headroom`.
- [x] Add `src/local/xs.ts` with `local.xs-security-roles`,
      `local.xs-app-destinations`, `local.xs-app-auth`,
      `local.mta-cds-requires` and `local.node-engine`; integrate into
      `scanProject` and the health endpoint.
- [x] Add the opt-in `readinessEndpoint` config and production-safe handler.
- [x] Document every new ID with an anchor in `CF_ASSESSMENT.md`.

## Tests

- `test/unit/cf-assess.test.ts`: new app/space checks.
- `test/unit/local.test.ts`: local XS/MTA/Node checks.
- `test/unit/readiness.test.ts`: ready, unavailable and install cases.
- `test/unit/health.test.ts`: local checks appear in the project scan.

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

Revert if a new check creates false failures without evidence, if the local
checks import `@sap/cds`, or if the readiness endpoint exposes details.

## Outcome

All Phase 4 checks shipped. CF checks are pure over existing evidence; local
checks are heuristic, credential-free and included in `scanProject`/the health
endpoint. The opt-in readiness endpoint returns only `{ status }` and checks the
database with `SELECT 1`. Full verification passed. Residual gaps: no compiled
CSN annotation walk and no remote binding check in readiness.
