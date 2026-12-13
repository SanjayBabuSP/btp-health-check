# Documentation index

This is the entry point for humans and AI agents. Read in this order.

## 1. Canonical knowledge

- [`01-canonical/AI_WIKI.md`](01-canonical/AI_WIKI.md) — **source of truth** for
  architecture, behaviour, rationale, verification commands and the change
  ledger. Update it in the same change as any code edit.

## 2. Rules

- [`AGENTS.md`](AGENTS.md) — documentation rules, naming scheme and the
  mandatory research + plan rule. All agents must follow it.

## 3. Research (evidence and observations)

- [`02-research/2026-11-28-btp-health-check-suite.md`](02-research/2026-11-28-btp-health-check-suite.md)
  — evidence and design constraints for the six-tool diagnostic suite.
- [`02-research/2026-11-28-production-template-upgrade.md`](02-research/2026-11-28-production-template-upgrade.md)
  — evidence for the inherited template baseline.
- [`02-research/2026-11-28-cf-assessment-and-hardening.md`](02-research/2026-11-28-cf-assessment-and-hardening.md)
  — verified v3 endpoints, F1–F10 evidence, OOM classification and Node EOL
  data.
- [`02-research/2026-12-13-sap-btp-hana-fiori-performance.md`](02-research/2026-12-13-sap-btp-hana-fiori-performance.md)
  — thematic digest of BTP, HANA, Fiori, ABAP and Node.js performance sources.
- [`02-research/_TEMPLATE.md`](02-research/_TEMPLATE.md) — template for new
  research notes. Dated notes use `YYYY-MM-DD-slug.md`.

## 4. Plans

- [`03-plans/2026-11-28-btp-health-check-suite.md`](03-plans/2026-11-28-btp-health-check-suite.md)
  — implementation plan and outcome for the six-tool suite.
- [`03-plans/2026-11-28-production-template-upgrade.md`](03-plans/2026-11-28-production-template-upgrade.md)
  — plan and outcome for the inherited template baseline.
- [`03-plans/2026-11-28-cf-assessment-and-hardening.md`](03-plans/2026-11-28-cf-assessment-and-hardening.md)
  — plan for the correctness fixes and the CF assessment layer.
- [`03-plans/_TEMPLATE.md`](03-plans/_TEMPLATE.md) — template for new plans.
  Dated plans use `YYYY-MM-DD-slug.md`.

## 5. Decisions

- [`04-decisions/2026-11-28-release-please-oidc.md`](04-decisions/2026-11-28-release-please-oidc.md)
  — release automation and Trusted Publishing.
- [`04-decisions/2026-11-28-package-entrypoints.md`](04-decisions/2026-11-28-package-entrypoints.md)
  — public API versus CAP plugin entrypoints.
- [`04-decisions/2026-11-28-cf-readonly-allowlist.md`](04-decisions/2026-11-28-cf-readonly-allowlist.md)
  — GET-only allow-list, redaction and deferred alias packages.
- [`04-decisions/_TEMPLATE.md`](04-decisions/_TEMPLATE.md) — template for new
  decision records.

## 6. Reference

- [`05-reference/API.md`](05-reference/API.md) — exported API, defaults,
  configuration precedence and packaging contract.
- [`05-reference/AUDIT.md`](05-reference/AUDIT.md) — CAP best-practice audit
  checks, category weights, scoring, CLI contract and limitations.
- [`05-reference/CF_ASSESSMENT.md`](05-reference/CF_ASSESSMENT.md) — every CF
  check ID, fix, docs anchor and permission.
- [`05-reference/RELEASE.md`](05-reference/RELEASE.md) — first npm release
  checklist and deferred adoption work.
- [`05-reference/_TEMPLATE.md`](05-reference/_TEMPLATE.md) — template for new
  reference notes.

## 7. SAP Community blog digests

- [`06-sap-community-blogs/sap-fiori-ui5-performance-guide.md`](06-sap-community-blogs/sap-fiori-ui5-performance-guide.md)
  — launchpad, UI5 async loading, Gateway caching, sizing and CAP caching,
  synthesised from the local SAP Community PDFs.

## Naming scheme

`NN-category/YYYY-MM-DD-slug.md` for dated working documents;
`NN-category/slug.md` for long-lived documents. `NN` is a two-digit ordering
prefix. Keep new root-level markdown out of `docs/`.
