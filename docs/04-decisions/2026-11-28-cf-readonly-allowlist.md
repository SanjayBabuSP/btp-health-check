# Decision — read-only CF allow-list and deferred alias packages

- Date: 2026-11-28
- Author: AI agent
- Status: accepted
- Research: `docs/02-research/2026-11-28-cf-assessment-and-hardening.md`
- Plan: `docs/03-plans/2026-11-28-cf-assessment-and-hardening.md`

## Context

The assessment layer reads Cloud Foundry through the installed CF CLI. Any
mistake in a path or a runner could turn a diagnostic into a mutating tool. The
review also found that `npx <alias>` resolves an npm package, not a bin inside
`btp-health-check`.

## Decision

All CF data access goes through a typed client that only exposes `get`, `list`
and `listWithIncluded`; every path is matched against a GET-only allow-list
before `cf curl` runs. `cf version` is the only other CF CLI command used during
a report, and `cf logs --recent` is the only text parser, used by the memory
command with anchored patterns and redaction. No mutating command or method is
reachable from the assessment API.

Alias packages (`odata-contract-diff`, `cf-env-drift`,
`cf-node-memory-guard`, `cds-i18n-check`) are deferred until name availability
is checked and the first release is stable. The README uses
`npx -p btp-health-check <alias>` and `npx btp-health-check <subcommand>`
instead of claiming that bare `npx <alias>` works.

## Alternatives considered

- Allow paths implicitly through `cf curl` — rejected: any typo or future edit
  can reach a mutating or unverified endpoint.
- Shell out to human-readable `cf` commands — rejected: output changes between
  CLI versions and locales, and mutations are only a typed command away.
- Publish alias packages in this change — rejected: package names must be
  checked, and a failed alias publication would distract from the first
  release. The decision can be revisited after 0.2.0.

## Consequences

- Positive: the blast radius is a small allow-list; tests can prove every
  recorded fixture path is allowed.
- Positive: offline bundles replay the same code path without the CF CLI.
- Negative: new endpoints require an explicit allow-list entry and a test.
- Follow-up work: check npm name availability and publish thin aliases, a
  GitHub Action and an Azure DevOps task after the first release.

## Evidence

- Source: `src/cf/allowlist.ts`, `src/cf/client.ts`, `test/unit/cf-client.test.ts`,
  `test/unit/cf-record.test.ts`.
- Source: CF v3 API reference for `ssh_enabled`, `droplets/current`,
  `processes/:guid/stats`, `service_credential_bindings`, and
  `environment_variable_groups` (verified 2026-11-28).
- Confidence: high for the allow-list boundary; medium for the eventual alias
  package names until registry availability is checked.

## Change ledger

Dated entries added to `docs/01-canonical/AI_WIKI.md`: 2026-11-28 Phase 1
(correctness fixes) and Phase 2 (CF assessment layer).
