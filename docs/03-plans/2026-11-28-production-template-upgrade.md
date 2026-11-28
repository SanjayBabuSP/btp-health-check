# Implementation plan — production-grade CAP plugin template

- Date: 2026-11-28
- Author: AI agent
- Status: done
- Research: `docs/02-research/2026-11-28-production-template-upgrade.md`

## Goal

Turn the starter into a typed, tested, publishable CAP plugin template with
guarded release automation and a reusable documentation workflow.

## Scope

- In scope: package identity/config, CAP entrypoint contract, types, tests,
  packaging checks, CI/release, docs, initializer.
- Out of scope: business logic, BTP deployment descriptors, UI.

## Steps

- [x] Replace `package.json` scripts, exports, files, peer/dev dependencies.
- [x] Split `tsconfig.json` and `tsconfig.test.json`; add `@cap-js/cds-types`.
- [x] Add `src/meta.ts`, `src/types.ts`, validated config and demo hook.
- [x] Export the public API from `src/main.ts`; keep `cds-plugin.js` as the CAP
      subpath runtime.
- [x] Add unit tests and real CAP integration tests with `CDS_PLUGINS`.
- [x] Add `verify-package`, `check-publishable`, `check-pack-size` and
      `init-template` scripts.
- [x] Add CI matrix, release-please with OIDC/canary, Dependabot, Prettier,
      EditorConfig and security policy.
- [x] Add the docs tree, templates, API reference and AI wiki.
- [x] Generate a plugin-focused README for derived packages.
- [x] Align `package.json` license with the MIT `LICENSE`.
- [x] Pin `@eslint/js` ^9 and regenerate the lockfile with npm 10 so CI's
      Node 20/22 `npm ci` jobs resolve the same tree.

## Tests

- `test/unit/config.test.ts` — precedence, validation, frozen defaults.
- `test/unit/plugin.test.ts` — activation, disabled path, demo hook.
- `test/unit/utils.test.ts` — record guard.
- `test/integration/plugin.integration.test.ts` — seeded OData, metadata,
  response header proving discovery and config.
- `scripts/verify-package.mjs` — build outputs, exports, CAP subpath resolution.

## Verification

```bash
npm run format:check
npm run lint
npm run test:coverage
npm run check:package
npm test
```

Final run: all passed. `npm audit --omit=dev` reported 0 vulnerabilities.
The lockfile was rechecked with npm 10.8.2, 10.9.4, 11.6 and 12.2 `ci
--dry-run`; a clean npm 10 install also passed lint, format, build and tests.

## Rollback

Revert if CAP cannot resolve `<package>/cds-plugin` with the new exports map, or
if `npm ci` fails on any CI matrix entry. Both are covered by tests and the
integration suite.

## Outcome

The template now produces a typed plugin with 23 unit and 3 integration tests,
100% statement/line unit coverage, passing `publint`/`attw`/size checks, and a
release pipeline that never publishes while `private` is set. A derived package
(`@acme/cap-audit`) was initialized in a clean copy and passed build, unit,
integration and `publint` checks.
