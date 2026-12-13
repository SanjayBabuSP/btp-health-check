# Implementation plan — move the npm package to the `@sanjay-sde` scope

- Date: 2026-11-29
- Author: opencode agent
- Status: done
- Research: `docs/02-research/2026-11-29-npm-scope-migration.md`

## Goal

Publish the package as `@sanjay-sde/btp-health-check` while keeping every
runtime and CLI identity (`btp-health-check`, bins, report schema, CDS config
key) unchanged.

## Scope

- In scope: `package.json` npm name, lockfile root name, README install and
  badge links, API entrypoint paths, release checklist and npm/OIDC bootstrap
  instructions, AI wiki ledger.
- Out of scope: CLI/binary names, report `tool` value, report schema `const`,
  `PLUGIN_NAME`, `CONFIG_KEY`, `LOG_NAMESPACE`, GitHub repository URLs, source
  logic, release-please configuration, workflow triggers.
- Out of scope (manual, maintainer): unpublishing the old unscoped package,
  first publish to the `sanjay-sde` org, `npm trust github` configuration.

## Steps

- [x] Add the research note and this plan (docs only).
- [x] `package.json` — set `"name": "@sanjay-sde/btp-health-check"`; keep bins,
      exports, repository, `publishConfig.access`.
- [x] `package-lock.json` — refresh root `name` with
      `npm install --package-lock-only --ignore-scripts`.
- [x] `README.md` — npm version/license badges, install command, `npx -p`
      examples and the schema require path move to the scoped name; `npx
btp-health-check ...` command examples stay unchanged.
- [x] `docs/05-reference/API.md` — entrypoint paths move to the scoped name;
      add a note that the tool/report identity stays `btp-health-check`.
- [x] `docs/05-reference/RELEASE.md` — replace the bootstrap section with the
      scoped first-publish, `npm trust github`, old-package unpublish and OIDC
      validation sequence.
- [x] `docs/01-canonical/AI_WIKI.md` — record the package-name/tool-name split
      and add a dated ledger entry.
- [x] Leave `.github/workflows/release.yml` unchanged: it reads the package
      name from `package.json` and already passes it to `npm view`/`npm publish`.

## Tests

- No new behaviour. Existing tests that assert the unscoped `tool` value
  (`test/unit/*`, `test/integration/plugin.integration.test.ts`) are the
  regression guard that the rename did not leak into the report identity.
- `npm run check:package` validates the scoped tarball (publint, attw, size).

## Verification

```bash
npm install --package-lock-only --ignore-scripts
npm run format:check
npm run lint
npm run build
npm run test:unit
npm run test:integration
npm run check:package
```

Manual npm verification after merge:

```bash
npm login
npm trust github @sanjay-sde/btp-health-check \
  --file release.yml --repo SanjayBabuSP/btp-health-check --allow-publish
# if the registry rejects the trust call for an unpublished package:
npm publish --access public
npm trust github @sanjay-sde/btp-health-check \
  --file release.yml --repo SanjayBabuSP/btp-health-check --allow-publish
npm unpublish btp-health-check --force   # before 2026-12-01T11:24Z
```

## Rollback

Revert the package name and documentation if the scoped name is rejected or the
`sanjay-sde` org cannot publish. The old unscoped package keeps working until it
is explicitly unpublished; do not unpublish it before the scoped package is
confirmed.

## Outcome

Shipped the npm-only rename to `@sanjay-sde/btp-health-check`. Lockfile, README,
API entrypoints, release checklist and wiki were updated; runtime identity
(`PLUGIN_NAME`, bins, report schema, config key, log namespace) is unchanged.
`format:check`, `lint`, `build`, `test:unit` (226), `test:integration` (7),
`test:coverage` and `check:package` (verify, size, publint, attw) pass.

Residual gaps: the maintainer still has to publish the scoped package, create
the `npm trust github ... --allow-publish` configuration, unpublish the old
unscoped package before 2026-12-01T11:24Z, and validate OIDC with a canary run.
