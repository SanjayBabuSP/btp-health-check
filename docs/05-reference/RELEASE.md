# First npm release checklist

- Status: ready for maintainer review
- Target: `0.2.0` (release-please), Node.js `>=22`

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
- [ ] Publish `0.2.0` with provenance through the existing release-please OIDC
      workflow (maintainer). Use a `feat!:` commit for the Node.js `>=22`
      engine change so release-please records the breaking change in the
      generated CHANGELOG.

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
