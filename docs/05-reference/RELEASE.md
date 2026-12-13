# First npm release checklist

- Status: ready for maintainer review
- Target: `1.0.0` (release-please), npm package
  `@sanjay-sde/btp-health-check`, Node.js `>=22`

## npm bootstrap (required once)

The npm package moved from the personal unscoped `btp-health-check` to the
`sanjay-sde` organisation as `@sanjay-sde/btp-health-check`. Only the npm
package name changed: the CLI bins, report `tool` field, report schema, CDS
config key and log namespace stay `btp-health-check`.

npm trusted publishing needs an existing package, so the scoped package needs a
one-time bootstrap. The canary job skips publishing until the package exists;
the release job fails with an explicit instruction instead of a misleading
`ENEEDAUTH`/`404`.

1. From a maintainer machine, run `npm login` and confirm the account can
   publish to the `sanjay-sde` scope (`npm whoami`).
2. Try to create the trusted publisher first; npm 12 does not check package
   existence from the CLI:

   ```bash
   npm trust github @sanjay-sde/btp-health-check \
     --file release.yml \
     --repo SanjayBabuSP/btp-health-check \
     --allow-publish
   ```

   All fields are case-sensitive; `--file` is the bare workflow filename, not a
   path. `--allow-publish` is required because configurations created after
   2026-09-03 default to stage publishing only. Leave `--environment` out
   unless the workflow jobs add one. A new configuration must complete its
   first successful publish within two days or it expires.

3. If the registry rejects the trust call for an unpublished package, publish
   the current version manually from the release commit, then run the trust
   command again:

   ```bash
   npm publish --access public
   npm trust github @sanjay-sde/btp-health-check \
     --file release.yml \
     --repo SanjayBabuSP/btp-health-check \
     --allow-publish
   ```

   A manual publish consumes the current version, so validate OIDC with the
   next release (or a pushed commit that runs the canary job), not by re-running
   the same version.

4. Remove the old unscoped package from the personal account. It was created on
   2026-11-28T11:24Z, so a full unpublish is allowed until 2026-12-01T11:24Z:

   ```bash
   npm unpublish btp-health-check --force
   npm view btp-health-check version   # expect E404
   ```

   Do this only after the scoped package is confirmed on npm.

5. After `npm trust` succeeds, set the repository variable
   `NPM_TRUSTED_PUBLISHING=true`:

   ```bash
   gh variable set NPM_TRUSTED_PUBLISHING --body true
   ```

   The canary and release publish jobs are gated on this variable so a push to
   `main` cannot fail every time with `ENEEDAUTH` before the trusted publisher
   exists. Until it is set, the jobs skip cleanly.

6. Re-run the release workflow, or run **Actions → Release → Run workflow**
   (manual dispatch), to publish with OIDC and provenance. The canary job stays
   skipped until the scoped package exists and the trusted-publisher variable is
   enabled.

The workflow intentionally does **not** set `registry-url` in
`actions/setup-node`. That option writes a dummy `NODE_AUTH_TOKEN` into
`~/.npmrc`; npm then uses that token instead of OIDC and the publish fails with
a misleading `404`/`ENEEDAUTH`. Do not add `NODE_AUTH_TOKEN` or `NPM_TOKEN`
secrets to the publish jobs.

If the canary job still fails with `ENEEDAUTH` after the variable is enabled,
check the trusted-publisher fields on npmjs.com: the repository must be
`SanjayBabuSP/btp-health-check`, the workflow filename must be exactly
`release.yml`, and the publisher must allow `npm publish` (not only stage
publish). Run `npm trust list @sanjay-sde/btp-health-check` after `npm login`
to inspect the configured relationships.

## Before publishing

- [x] F1–F10 resolved (see the research note and the AI wiki ledger).
- [x] `app`, `space`, `cf record`, `app --from` and `destination --app` are
      implemented and covered by unit tests.
- [x] No human-readable app/service output is parsed except `cf logs
--recent`; `cf version` is gated by a version regex, and the fallback
      `cf app` parser is offline-only.
- [x] Recorded bundles are redacted and scanned for JWTs, PEM material, client
      secrets and URL credentials.
- [x] `npm run format:check`, `npm run lint`, `npm run build`,
      `npm run test:unit`, `npm run test:integration`,
      `npm run test:coverage` and `npm run check:package` pass.
- [ ] `npm run check:package` on the release commit (maintainer, after the
      version bump). The tarball must not include test fixtures with real data.
- [ ] README demo GIF for `btp-health-check app my-app` (maintainer asset).
- [x] README has a symptom-to-command table, a security section, the
      read-only/allow-list rules and the CF permissions per command.
- [x] Every check ID links to `docs/05-reference/CF_ASSESSMENT.md#<id>`.
- [x] The CI matrix tests Node 22 and 24; Node 20 is not tested because the
      package requires `>=22`.
- [x] Repository setting **Actions → General → Workflow permissions → Allow
      GitHub Actions to create and approve pull requests** is enabled, so
      release-please can open its PR.
- [ ] Publish `@sanjay-sde/btp-health-check` with provenance through the
      existing release-please OIDC workflow after the scope migration
      (maintainer).
- [ ] Set repository variable `NPM_TRUSTED_PUBLISHING=true` after the trusted
      publisher is configured (maintainer).
- [ ] Unpublish the old unscoped `btp-health-check` (maintainer, before
      2026-12-01T11:24Z).

## Deferred

- Thin alias packages (`odata-contract-diff`, `cf-env-drift`,
  `cf-node-memory-guard`, `cds-i18n-check`). Check npm name availability first;
  see `docs/04-decisions/2026-11-28-cf-readonly-allowlist.md`.
- GitHub Action and Azure DevOps task for `odata`/`i18n`.
- `destination --app --in-container` (§3.6). It is the only planned `cf ssh`
  path and must stay opt-in, print the command, enforce a timeout and never put
  secrets on the command line.
- Kubernetes/Kyma support. The cgroup logic already applies; the CF v3 client
  does not.

## Smoke commands

```bash
npx btp-health-check app my-app --env prod --project . --probe
npx btp-health-check space --deep --format markdown
npx btp-health-check cf record my-app --out ./bundle
npx btp-health-check app my-app --from ./bundle --format sarif
npx btp-health-check destination S4_BP --app my-app --probe
```
