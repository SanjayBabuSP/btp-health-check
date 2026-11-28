# Research note — all-in-one BTP/CAP diagnostic suite

- Date: 2026-11-28
- Author: opencode agent
- Status: confirmed (implemented)
- Related plan: `docs/03-plans/2026-11-28-btp-health-check-suite.md`

## Question

Which diagnostics from `npm-ideas.md` and `npm-ideas-2.md` can be shipped safely in
one TypeScript npm package built from `cap-js-plugin-template`, and what contract
must each tool honour so a developer can find and fix real application errors?

## Evidence

- `npm-ideas-2.md` §3.1 (`btp-health-check`), §3.2 (`odata-contract-diff`),
  §3.3 (`cf-node-memory-guard`) and §3.5 (`cf-env-drift`): problem statements,
  check chains, output formats, redaction requirements and non-goals.
- `npm-ideas.md` §4.2 (`cds-dev-users`) and §4.8 (`cds-i18n-check`): mocked-auth
  pain, cookie-to-`Authorization` mechanism, i18n bundle rules and CI usage.
- `@sap/cds@9.9.1` source in the template's `node_modules`:
  `lib/srv/middlewares/index.js` exposes `cds.middlewares.add(mw, { before: 'auth' })`;
  `lib/srv/middlewares/auth/basic-auth.js` reads `req.headers.authorization` and
  falls back to anonymous unless `login_required`; `lib/server.js` emits
  `bootstrap` with the Express app before services are served.
- `@cap-js/cds-test` request helper accepts axios-like config objects, so
  integration tests can send a `cookie` header.
- npm registry on 2026-11-28: `fast-xml-parser@5.12.1`, `commander@14` available.
- Runtime environment: Node >= 20 provides native `fetch`, `AbortSignal.timeout`
  and `v8.writeHeapSnapshot`.

## Findings

- Confidence high: one package can expose the six tools as one CLI with aliases,
  one library barrel and one CAP plugin, provided the CAP-only code
  (`src/cds-plugin.ts`, dev users, health endpoint) is not imported by the CLI.
- Confidence high: metadata diffing needs an XML parser that removes namespace
  prefixes and preserves attributes; `fast-xml-parser` covers EDMX V2 and V4
  with one configuration.
- Confidence high: destination diagnostics must be read-only and redact secrets
  by default. The Destination service Find Destination response already carries
  `authTokens[].error`, which is the highest-value evidence to surface.
- Confidence high: `cds-dev-users` must fail closed when `NODE_ENV=production`,
  `cds.env.production` is true, or the auth kind is not `mocked`/`basic`. A
  `cds-dev-user` cookie can override `Authorization` only for configured users.
- Confidence medium: CF memory diagnosis can be implemented without CF API
  credentials by reading cgroups and `MEMORY_LIMIT`, plus parsing `cf app` and
  `cf events` text; the CLI must offer offline inputs for CI and tests.
- Confidence medium: CF drift is best modelled as a normalized JSON snapshot
  (env, bindings, routes, processes, destinations) so snapshots can be reviewed,
  diffed in CI and compared without storing secrets. Live collection uses
  `cf curl`.
- Confidence high: i18n keys can be extracted reliably enough for a CI check by
  parsing `.properties`/`.csv` bundles and matching `{i18n>key}` usage in CDS,
  XML views and `manifest.json`; keys built at runtime remain an accepted
  false-positive risk.
- Confidence high: the template's demo hook is not suitable for the new package,
  so `applyPlugin` must be replaced with explicit installers and the docs,
  exports and verification script must be updated in the same change.

## Measurements

| Case                           | Observed                                        | Expected                                         | Delta   |
| ------------------------------ | ----------------------------------------------- | ------------------------------------------------ | ------- |
| CAP middleware insertion point | `cds.middlewares.add` before `auth`             | Cookie to Basic conversion before auth           | matches |
| CAP bootstrap event            | `cds.emit('bootstrap', app)` before `cds.serve` | Global `/-/...` routes can be mounted first      | matches |
| CAP basic auth                 | Reads `req.headers.authorization`               | Overwriting/deleting the header changes identity | matches |
| Template quality gates         | 90% statements / 85% branches unit coverage     | Keep gates for new pure modules                  | matches |

## Open unknowns

- Real Destination service responses vary by service version; the diagnostics
  accept `destinationConfiguration` and `destination` shapes and treat unknown
  shapes as a warning rather than a crash.
- CF v3 API response fields can vary by CAPI version; live collection degrades
  to optional fields and tests use fixtures.
- SAP may later ship user switching or richer destination diagnostics. The
  package documents that it fills a development-time gap.
- Complex right-to-left i18n runtime keys cannot be proven statically; the check
  reports only statically visible keys.

## Conclusion

It is safe to implement the six tools in one package with a read-only,
redaction-first design. The CLI and library must be usable without `@sap/cds`;
the CAP plugin only activates development aids and adds no runtime business
behaviour. Static tools (OData diff, i18n, drift) are deterministic and
unit-testable; BTP/CF tools require injectable fetch/CLI runners so they can be
verified without live credentials.
