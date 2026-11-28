# Decision — release-please with OIDC Trusted Publishing

- Date: 2026-11-28
- Author: AI agent
- Status: accepted
- Research: `docs/02-research/2026-11-28-production-template-upgrade.md`
- Plan: `docs/03-plans/2026-11-28-production-template-upgrade.md`

## Context

The starter used semantic-release with an `NPM_TOKEN` secret. The reference
project uses release-please, a publishability preflight, canary versions and npm
Trusted Publishing. Long-lived tokens are a supply-chain risk and the template
must never publish itself.

## Decision

Use release-please to manage versions and changelogs, npm Trusted Publishing
(OIDC) with provenance for publishes, a preflight job that skips all release
work while `package.json` is private, and canary publishes for non-release
pushes.

## Alternatives considered

- semantic-release — works, but needs a long-lived `NPM_TOKEN` and the template
  already carried it; release-please gives explicit release PRs and a manifest.
- Manual `npm publish` — no provenance, no changelog discipline, easy to forget
  the packaging gates.

## Consequences

- Positive: no npm token secret; release notes and versions are reviewable;
  the private template cannot publish accidentally.
- Negative: maintainers must follow Conventional Commits and merge release PRs.
- Follow-up: configure the npm Trusted Publisher after creating a derived repo.

## Evidence

- Reference `.github/workflows/release.yml` and `release-please-config.json`.
- `scripts/check-publishable.mjs` blocks private/template/placeholder metadata.
- Derived-package dry run: preflight skipped publishing while private; after
  initialization, `check-publishable` passed and `publint` reported all good.
- Confidence: high.

## Change ledger

Recorded in `docs/01-canonical/AI_WIKI.md` §7 and §10.
