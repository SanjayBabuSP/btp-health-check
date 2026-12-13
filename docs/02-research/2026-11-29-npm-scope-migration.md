# Research note — move the npm package to the `@sanjay-sde` scope

- Date: 2026-11-29
- Author: opencode agent
- Status: confirmed
- Related plan: `docs/03-plans/2026-11-29-npm-scope-migration.md`

## Question

The package is currently published as the unscoped `btp-health-check` under the
personal npm account `sanjaybabusp`. It must be published under the
`sanjay-sde` organisation instead, and it must disappear from the personal
package list. What exactly has to change in the repository, in the npm
configuration and in the release workflow?

## Evidence

- npm registry, 2026-11-29:
  `npm view btp-health-check versions time maintainers` returns `0.0.0-stage`
  and `0.2.0`, maintainer `sanjaybabusp`, created `2026-11-28T11:24:20Z`.
- npm registry, 2026-11-29: `npm view @sanjay-sde/btp-health-check` returns
  404, so the scoped name is free.
- npmjs.com org page (maintainer screenshot): `sanjay-sde` exists and owns two
  packages, both scoped (`@sanjay-sde/cap-js-log-control`,
  `@sanjay-sde/xdp-pdf-renderer`).
- npm docs, trusted publishing (fetched 2026-11-29):
  - the package name may be scoped; publishing a scoped public package needs
    `--access public`;
  - the trusted-publisher fields are case-sensitive and the workflow filename
    is the bare file name (`release.yml`);
  - `repository.url` in `package.json` must match the GitHub repository;
  - configurations created after 2026-09-03 default to stage-publish only and
    need "Allow npm publish" for direct `npm publish`;
  - a new configuration must complete its first successful publish within two
    days or it expires;
  - `ENEEDAUTH` is the documented symptom of a missing or mismatched trusted
    publisher.
- `npm trust github --help` on npm 12.2.0: `--file`, `--repo`, `--environment`,
  `--allow-publish`, `--allow-stage-publish`. The command posts to
  `/-/package/<name>/trust` and does not itself check that the package exists.
- Repository code: `src/meta.ts` `PLUGIN_NAME` is used to build GitHub URLs
  (`https://github.com/SanjayBabuSP/${PLUGIN_NAME}`), the report `tool` field
  and the report schema `const`. The six bin names are CLI command names.

## Findings

- High: the scoped name `@sanjay-sde/btp-health-check` is available.
- High: the old unscoped package must be unpublished (or transferred) to leave
  the personal package list; npm has no rename operation, so the scoped name is
  a new package with its own trusted-publisher configuration. All old versions
  are less than 72 hours old on 2026-11-29, so a full `npm unpublish
btp-health-check --force` is permitted; after 2026-12-01T11:24Z only
  per-version unpublishing is possible.
- High: only the npm package name changes. `PLUGIN_NAME` (`btp-health-check`),
  the report `tool` value, the report schema `const`, the CDS config key
  (`btpHealthCheck`), the log namespace, the health route and all six bin names
  stay unchanged. Changing them would break the published report schema and the
  documentation URLs, neither of which is part of the move.
- High: the trusted publisher must be recreated for the scoped name; an
  existing configuration for `btp-health-check` does not transfer.
- Medium: `npm trust github @sanjay-sde/btp-health-check ... --allow-publish`
  may work before the first publish because the CLI only posts the trust
  configuration. If the registry rejects it with 404, the fallback is one manual
  `npm publish --access public`, then configure trust, then let CI publish the
  next version because the manually published version cannot be republished.
- High: `repository.url` already points at `SanjayBabuSP/btp-health-check`, so
  the npm-side repository check stays satisfied.

## Measurements

| Case                                | Observed               | Expected     | Delta |
| ----------------------------------- | ---------------------- | ------------ | ----- |
| `npm view @sanjay-sde/...`          | 404                    | available    | none  |
| Old package versions                | `0.0.0-stage`, `0.2.0` | two versions | none  |
| Old package age at 2026-11-29 16:45 | ~29 h                  | < 72 h       | none  |
| `npm view btp-health-check latest`  | `0.2.0`                | `0.2.0`      | none  |

## Open unknowns

- Whether the npm registry accepts a trust configuration for a package that has
  never been published. Resolve by running `npm trust github` before the first
  publish; if it returns 404, use the manual bootstrap.
- Whether the `sanjay-sde` organisation requires extra 2FA or a team role for
  publishing. The maintainer account owns the org, so this is expected to work.

## Conclusion

Rename only the npm package identity to `@sanjay-sde/btp-health-check`, update
install/import documentation and the release checklist, and recreate the
trusted publisher for the new name. Keep every runtime identity unscoped. The
old package can be fully unpublished until 2026-12-01T11:24Z and should be
removed only after the scoped package is confirmed on npm. No source logic
changes are needed.
