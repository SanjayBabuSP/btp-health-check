# Decision — separate public API and CAP plugin subpaths

- Date: 2026-11-28
- Author: AI agent
- Status: accepted
- Research: `docs/02-research/2026-11-28-production-template-upgrade.md`
- Plan: `docs/03-plans/2026-11-28-production-template-upgrade.md`

## Context

CAP resolves `<package>/cds-plugin` by name. TypeScript and bundlers also expect
the package root and every exported subpath to resolve to matching runtime and
declaration files. The starter exposed `main: cds-plugin.js`, which has no
exports while `dist/main.d.ts` declared a public API.

## Decision

Point the package root and `./plugin` export at `dist/main.js` / `dist/main.d.ts`
(the programmatic API), and expose `./cds-plugin` and `./cds-plugin.js` to the
side-effect root `cds-plugin.js` with `dist/cds-plugin.d.ts` as its types. Run
Are the Types Wrong with the `node16` profile because the package requires
Node 20+.

## Alternatives considered

- Keep the root as `cds-plugin.js` — `attw` reports named exports that do not
  exist at runtime, and consumers cannot import the API from the root.
- Drop the `exports` map — CAP still works, but the package loses encapsulation
  and cannot expose a typed subpath.
- Add a root `plugin.js` shim — extra file and no benefit over an export map.

## Consequences

- Positive: `attw` and `publint` are green; CAP discovery and public API imports
  both work.
- Negative: `require('<package>')` no longer activates the plugin implicitly;
  CAP activation happens through the `./cds-plugin` subpath it already uses.
- Follow-up: re-check the CAP plugin loader on every CAP major upgrade.

## Evidence

- `node_modules/@sap/cds/lib/plugins.js` uses `require.resolve(pkg + '/cds-plugin')`.
- `scripts/verify-package.mjs` asserts both resolutions.
- Integration tests resolve the plugin through the package name via
  `CDS_PLUGINS`.
- Confidence: high.

## Change ledger

Recorded in `docs/01-canonical/AI_WIKI.md` §5 and §10.
