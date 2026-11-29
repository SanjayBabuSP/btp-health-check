# Implementation plan — Phase 2 read-only CF command parity

- Date: 2026-11-29
- Author: opencode (agent)
- Status: done
- Research: `docs/02-research/2026-11-29-phase-2-cf-parity.md`

## Goal

Add a `btp-health-check cf <command>` group that mirrors every read-only `cf`
debugging command, returns the v1 envelope with built-in analysis, works
offline from a bundle and never issues a write.

## Scope

- In scope: allow-list additions, inspect types/collectors/analyzers,
  `createCfInspector`, CLI subcommands, text/JSON/Markdown/SARIF/LLM output,
  redacted manifest text, permission `skip` findings, fixtures/tests, docs.
- Out of scope: timeline and doctor (Phase 3), new checks in Phase 4, MCP
  (Phase 6). State-changing `cf` commands remain unsupported suggestions.

## Steps

- [x] 2.2.1 Extend the GET-only allow-list with roles, tasks, builds, packages,
      droplets, revisions, sidecars, manifest, stacks, buildpacks, security
      groups, marketplace and offering detail paths; add traversal tests.
- [x] 2.2.2 Add inspect types to `src/cf/types.ts` and collectors/analyzers in
      `src/cf/inspect/`.
- [x] 2.2.3 Extend process-stat parsing with optional CPU, entitlement, log
      rate, details, isolation segment and host.
- [x] 2.2.4 Read all audit-event types for `cf events`; keep the crash-only
      query for `app.crashes`.
- [x] 2.2.5 Add `createCfInspector` and export it from `src/main.ts`.
- [x] 2.2.6 Wire every `cf` subcommand through the inspector, keeping
      `cli.ts` thin.
- [x] 2.2.7 Extend `cf record` to record the new request families.
- [x] 2.2.8 Map permission errors to `skip` findings with `requires`.
- [x] Add text renderer and common `--format/--output/--from/--space` flags.
- [x] Document new finding IDs and anchors in `CF_ASSESSMENT.md`.

## Tests

- `test/unit/cf-inspect.test.ts`: one collector/analysis test per command,
  envelope schema validation, text rendering, permission skip and fixture
  offline replay.
- `test/unit/cf-client.test.ts`: new allow-list paths and traversal rejection.
- `test/unit/cf-record.test.ts`: new bundle files stay redacted and
  allow-listed.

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

Revert if any new path is not a GET, if a secret reaches output or a bundle, if
`--from` needs CF credentials, or if `cli.ts` starts importing `@sap/cds`.

## Outcome

All parity commands shipped: `target`, `whoami`, `apps`, `app`, `env`, `events`,
`logs`, `services`, `service`, `service-keys`, `routes`, `tasks`, `builds`,
`droplets`, `packages`, `revisions`, `sidecars`, `manifest`, `health-check`,
`stacks`, `buildpacks`, `security-groups`, `quota`, `marketplace` and `get`.
The allow-list has explicit GET patterns for every endpoint; traversal is
rejected. `createCfInspector` works live, from a bundle and with injected
client/target for tests. `cf record --include` records the new families plus
redacted logs. Permission failures become `skip` findings with `requires`.

Residual gaps: `/v3/roles` role requirements vary by foundation and are recorded
as an open unknown; `cf logs` keeps a conservative text classifier until Phase
3; manifest output is returned as redacted text rather than parsed YAML.
Verification passed, including coverage (68.2% branches) and `check:package`
(145 KB packed).
