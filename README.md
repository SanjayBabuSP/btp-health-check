# btp-health-check

[![CI](https://github.com/SanjayBabuSP/btp-health-check/actions/workflows/ci.yml/badge.svg)](https://github.com/SanjayBabuSP/btp-health-check/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/btp-health-check.svg)](https://www.npmjs.com/package/btp-health-check)
[![license](https://img.shields.io/npm/l/btp-health-check.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)

> All-in-one diagnostics for SAP BTP, CAP and Cloud Foundry: OData contract diff,
> destination checks, memory guard, environment drift, i18n checks and dev user
> switching.

`btp-health-check` finds the errors that make a CAP app fail in QA or on BTP and
explains what to change. It is one npm package with six tools, a CI-friendly CLI,
a typed library API and an optional development-only CAP plugin.

| Tool                   | What it answers                                                               |
| ---------------------- | ----------------------------------------------------------------------------- |
| `odata-contract-diff`  | Which `$metadata` changes will break a consumer?                              |
| `btp-health-check`     | Why does a destination call return 401, 403, 502 or a timeout?                |
| `cf-node-memory-guard` | Why does the app die with exit status 137?                                    |
| `cf-env-drift`         | What differs between DEV and QA: env, bindings, routes, memory, destinations? |
| `cds-i18n-check`       | Which translation keys are missing, unused or duplicated?                     |
| `cds-dev-users`        | How do I switch mocked CAP users without incognito windows?                   |

Everything is read-only. Tokens, passwords, client secrets and certificate
material are never written to disk, and reports redact them by default.

---

## Installation

```bash
npm install --save-dev btp-health-check
# or run the CLI without installing
npx btp-health-check --help
```

`@sap/cds` is an optional peer dependency. The CLI and library work outside a CAP
project; the development plugin activates only when CAP is present.

## CLI

All tools are subcommands of `btp-health-check`. Each tool is also exposed under
its own bin name, so `npx odata-contract-diff ...`, `npx cds-i18n-check ...` and
the other names work as aliases.

```bash
npx btp-health-check odata old.xml new.xml --fail-on breaking
npx btp-health-check destination S4_BP --service-key ./dest-key.json --probe
npx btp-health-check memory explain my-app
npx btp-health-check drift dev.json qa.json --rules expected.json
npx btp-health-check i18n . --langs de,fr --fail-on missing,duplicate
npx btp-health-check users --project .
npx btp-health-check scan . --metadata ./metadata.xml --baseline ./baseline.xml
```

### OData contract diff

Compares two EDMX V2/V4 documents and classifies each change as `breaking`,
`risky` or `compatible`.

```bash
npx odata-contract-diff \
  https://qa.example.com/sap/opu/odata/sap/API_X/$metadata \
  ./baseline.xml \
  --format markdown --fail-on breaking
```

Rules include removed entities, sets, properties, keys, navigation properties,
operations and parameters; type changes; narrowed `MaxLength`, `Precision` and
`Scale`; nullable changes; multiplicity changes; and V2 `sap:creatable`,
`sap:updatable` flips. Output formats: `text`, `json`, `markdown`, `sarif`
(GitHub code scanning). Annotations are ignored unless `--annotations` is passed.

### Destination health check

Runs a read-only check chain: binding → token → destination lookup → property
consistency → user JWT → `authTokens` → connectivity → optional probe. It stops
at the first failure unless `--all` is used.

```bash
npx btp-health-check destination S4_BP \
  --service-key ./destination-key.json \
  --user-token ./jwt.txt \
  --probe --format text
```

Sources can be a service key, `default-env.json`, `.cdsrc-private.json`, a
`cf env` export, or the process environment. Use `--offline` with
`--destination-json` to diagnose a saved Find Destination response without a
network call. Common errors (`invalid_client`, missing scopes, SAML assertion
failures, Cloud Connector location IDs, 502/503, CSRF, `sap-client`) are mapped
to a likely cause and fix.

### CF memory guard

```bash
npx btp-health-check memory status
npx btp-health-check memory watch --interval 15000 --heap-snapshot
npx btp-health-check memory explain my-app
npx btp-health-check memory suggest my-app --observed-rss 620
```

Detects cgroup v1/v2, `MEMORY_LIMIT`, `MEMORY_AVAILABLE` and `VCAP_APPLICATION`
limits, samples RSS/heap/external/ArrayBuffer memory, warns before the quota is
hit and recommends `--max-old-space-size` and container memory. `explain` reads
`cf app` and `cf events` and explains exit status 137 without requiring a live
Cloud Foundry session in tests; saved outputs can be passed with `--app-text`,
`--events` and `--logs`.

### CF environment drift

```bash
npx btp-health-check snapshot my-app --out dev.json
npx btp-health-check snapshot my-app --out qa.json
npx btp-health-check drift dev.json qa.json --format html --output drift.html
```

Snapshots contain env variables, service bindings and plans, routes, process
counts and memory, buildpacks/stack and optional destinations. Secret env values
are stored as hashes so differences are still visible without leaking values.
Declare expected differences in a rules file:

```json
{
  "expected": [
    { "path": "env.LOG_LEVEL", "reason": "QA logs at info" },
    { "path": "routes.**" },
    { "path": "destinations.S4.URL" }
  ]
}
```

A non-zero exit code means unexpected drift. Use `--no-fail` for reporting-only
pipelines.

### i18n check

```bash
npx cds-i18n-check . --langs de,fr --fail-on missing,duplicate
npx cds-i18n-check . --format markdown --output i18n.md
```

Scans `.cds`, UI5 XML views and `manifest.json` for `{i18n>key}` usage, then
checks `.properties` and `.csv` bundles under `i18n/` and `_i18n/`. Reports
missing keys per language, unused keys, duplicates, extra keys and empty values.
`--no-fail` reports without failing CI.

### Dev users

The CLI lists configured mocked users:

```bash
npx cds-dev-users --project .
```

Inside a CAP server in a mocked development profile the plugin adds:

| Endpoint              | Behaviour                                                       |
| --------------------- | --------------------------------------------------------------- |
| `/-/users`            | Pick a user, see roles, tenant and attributes.                  |
| `/-/users?user=alice` | Set the `cds-dev-user` cookie and continue.                     |
| `/-/logout`           | Force anonymous requests even if the browser cached Basic auth. |
| `/-/btp-health-check` | Local project report (i18n, model, memory, bindings).           |

The middleware converts the cookie to an `Authorization` header before CAP's
auth middleware. It is disabled when `NODE_ENV=production`, when
`cds.env.production` is true, or when the auth kind is not `mocked`/`basic`.

## CAP plugin configuration

```json
{
  "cds": {
    "requires": {
      "btpHealthCheck": {
        "enabled": true,
        "devUsers": true,
        "healthEndpoint": "/-/btp-health-check",
        "memoryGuard": false,
        "exposeHealthInProduction": false
      }
    }
  }
}
```

| Field                      | Type                | Default               | Description                                                                                 |
| -------------------------- | ------------------- | --------------------- | ------------------------------------------------------------------------------------------- |
| `enabled`                  | `boolean`           | `true`                | Master switch.                                                                              |
| `devUsers`                 | `boolean`           | `true`                | Dev-only user switcher.                                                                     |
| `healthEndpoint`           | `string \| false`   | `/-/btp-health-check` | Project report endpoint.                                                                    |
| `memoryGuard`              | `boolean \| object` | `false`               | Runtime sampler; object accepts `intervalMs`, `warnAt`, `heapSnapshot`, `heapSnapshotPath`. |
| `exposeHealthInProduction` | `boolean`           | `false`               | Allow the health endpoint in production.                                                    |

Environment overrides: `BTP_HEALTH_CHECK_ENABLED`, `BTP_HEALTH_CHECK_DEV_USERS`,
`BTP_HEALTH_CHECK_HEALTH_ENDPOINT`, `BTP_HEALTH_CHECK_MEMORY_GUARD`,
`BTP_HEALTH_CHECK_MEMORY_INTERVAL_MS` and `BTP_HEALTH_CHECK_EXPOSE_HEALTH`.

Precedence: environment → `cds.requires.btpHealthCheck` → `cds.btpHealthCheck` →
defaults. Invalid sections and values are ignored.

## Programmatic API

```ts
import {
  diffMetadataXml,
  diagnoseDestination,
  explainCfCrash,
  compareSnapshots,
  checkI18n,
  startMemoryGuard,
  listMockedUsers,
} from 'btp-health-check';

const diff = diffMetadataXml(baselineXml, currentXml);
const report = await diagnoseDestination('S4_BP', { userToken });
const i18n = checkI18n({ root: process.cwd() });
const guard = startMemoryGuard({ limitBytes: 512 * 1024 ** 2 });
```

The package root exposes all tools and types. CAP loads the plugin through
`btp-health-check/cds-plugin`; the root API does not import `@sap/cds`.

## Security

- Read-only: the package never changes destinations, bindings, routes or app
  configuration.
- No telemetry, no token persistence, no `--show-secrets` default.
- Secret-looking values are replaced with `‹redacted:sha256-prefix›`.
- Dev user switching fails closed outside mocked/basic development profiles.
- Probes are opt-in, read-only by default and can be disabled with `--offline`.

## Development

```bash
npm install
npm run build
npm test
npm run test:coverage
npm run check:package
```

| Script                     | Description                                    |
| -------------------------- | ---------------------------------------------- |
| `npm run build`            | Compile TypeScript to `dist/`                  |
| `npm test`                 | Build and run unit + integration tests         |
| `npm run test:unit`        | Fast unit tests                                |
| `npm run test:integration` | In-process CAP server tests                    |
| `npm run lint`             | ESLint with zero warnings                      |
| `npm run format:check`     | Prettier check                                 |
| `npm run check:package`    | Build, verify exports, publint, types and size |

The integration test app lives in `test/app/` and proves that CAP auto-loads the
plugin, the user cookie changes the OData identity, logout forces anonymous
access and the health endpoint reports project state.

## Documentation

- `docs/01-canonical/AI_WIKI.md` — architecture and rationale
- `docs/05-reference/API.md` — exported API and configuration
- `docs/AGENTS.md` — required research + plan workflow

## License

MIT. See [LICENSE](LICENSE).
