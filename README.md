# btp-health-check

[![CI](https://github.com/SanjayBabuSP/btp-health-check/actions/workflows/ci.yml/badge.svg)](https://github.com/SanjayBabuSP/btp-health-check/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@sanjay-sde/btp-health-check.svg)](https://www.npmjs.com/package/@sanjay-sde/btp-health-check)
[![license](https://img.shields.io/npm/l/@sanjay-sde/btp-health-check.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](package.json)

> All-in-one diagnostics for SAP BTP, CAP and Cloud Foundry: OData contract diff,
> destination checks, memory guard, environment drift, i18n checks, CAP best-practice
> audit and dev user switching.

`btp-health-check` finds the errors that make a CAP app fail in QA or on BTP and
explains what to change. It is one npm package with a focused tool suite, two
read-only Cloud Foundry assessments (`app` and `space`), a Lighthouse-style CAP
audit, a CI-friendly CLI, a typed library API and an optional development-only CAP
plugin.

| Tool                   | What it answers                                                               |
| ---------------------- | ----------------------------------------------------------------------------- |
| `odata-contract-diff`  | Which `$metadata` changes will break a consumer?                              |
| `destination`          | Why does a destination call return 401, 403, 502 or a timeout?                |
| `cf-node-memory-guard` | Why does the app die with exit status 137?                                    |
| `cf-env-drift`         | What differs between DEV and QA: env, bindings, routes, memory, destinations? |
| `cds-i18n-check`       | Which translation keys are missing, unused or duplicated?                     |
| `cds-dev-users`        | How do I switch mocked CAP users without incognito windows?                   |
| `app`                  | Is the deployed app healthy, sized, bound and configured for production?      |
| `space`                | Which apps, services, routes and quotas need attention in this space?         |
| `audit`                | How does the CAP project score against SAP Node.js best practices?            |

Everything is read-only. Tokens, passwords, client secrets and certificate
material are never written to disk, and reports redact them by default.

---

## Installation

```bash
npm install --save-dev @sanjay-sde/btp-health-check
# or run the CLI without installing
npx btp-health-check --help
```

`@sap/cds` is an optional peer dependency. The CLI and library work outside a CAP
project; the development plugin activates only when CAP is present. Node.js 22 or
later is required; Node.js 20 reached end of life on 2026-04-30.

## CLI

All commands are subcommands of `btp-health-check`. The six legacy tool names are
also exposed under their own bin names after installation. `npx <alias>` resolves
an npm _package_, not a bin inside another package, so use
`npx -p @sanjay-sde/btp-health-check <alias>` or
`npx btp-health-check <subcommand>` when the package is not installed locally.

```bash
npx btp-health-check odata old.xml new.xml --fail-on breaking
npx btp-health-check destination S4_BP --service-key ./dest-key.json --probe
npx btp-health-check memory explain my-app
npx btp-health-check drift dev.json qa.json --rules expected.json
npx btp-health-check i18n . --langs de,fr --fail-on missing,duplicate
npx btp-health-check users --project .
npx btp-health-check scan . --metadata ./metadata.xml --baseline ./baseline.xml
npx btp-health-check audit . --format html --output cap-audit.html
npx btp-health-check audit . --min-score 90
npx btp-health-check app my-app
npx btp-health-check space --deep
```

When installed globally or locally, the short aliases work directly:

```bash
npx -p @sanjay-sde/btp-health-check odata-contract-diff old.xml new.xml
npx -p @sanjay-sde/btp-health-check cds-i18n-check . --langs de,fr
```

The destination tool has no self-named alias; use
`btp-health-check destination <name>` (or the `btp-health-check` bin) so the
command name is never confused with the program name.

### Exit codes

| Code | Meaning                                                                                                                       |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- |
| `0`  | No findings at or above the configured `--fail-on` threshold.                                                                 |
| `1`  | Findings at or above the threshold (or a failing `--fail-on` type).                                                           |
| `2`  | Usage or environment error: unknown flag, missing argument, invalid JSON, file not found, not logged in, or CF CLI not found. |

Help and version output exit `0`. CI pipelines can therefore separate "the
check found a problem" from "the check could not run".

### Report envelope and formats

Every report command accepts `--format text|json|markdown|sarif|llm`, and
`--output <file>` writes the chosen format to disk. `drift` and `audit` also
accept `html`. Text and Markdown keep the tool-specific layout. JSON is the
versioned v1 envelope:

```json
{
  "schemaVersion": 1,
  "tool": "btp-health-check",
  "command": "app",
  "version": "0.4.0",
  "generatedAt": "2026-11-29T00:00:00.000Z",
  "status": "fail",
  "summary": { "pass": 12, "warn": 2, "fail": 1, "info": 3, "skip": 0, "total": 18 },
  "findings": [
    {
      "id": "app.crashes",
      "title": "Crash evidence",
      "status": "fail",
      "cause": "An out-of-memory crash was recorded in the last 24 hours.",
      "fix": "Run `btp-health-check memory explain <app>`.",
      "docs": "https://github.com/SanjayBabuSP/btp-health-check/blob/main/docs/05-reference/CF_ASSESSMENT.md#app.crashes",
      "evidence": { "count24h": 1, "exitStatus": 137 },
      "next": ["btp-health-check memory explain my-app"]
    }
  ],
  "data": {},
  "warnings": []
}
```

The schema is shipped as `@sanjay-sde/btp-health-check/schema/report.v1.json` (draft
2020-12). `--format sarif` produces SARIF 2.1.0 with file/line locations where
the tool has them. `--format llm` produces compact Markdown for an AI chat with
only failing and warning findings (cause, fix, evidence, next step, docs) and a
hard cap of about 6,000 characters.

`memory`, `users` and `scan` still accept `--json` as a hidden, deprecated
alias for `--format json`; it prints a one-line warning to stderr. This is a
**breaking change for JSON consumers**: JSON is now the envelope above, not the
tool-specific report object. The typed library functions (`assessApp`,
`diagnoseDestination`, `checkI18n`, `diffModels`, `compareSnapshots`,
`explainCfCrash`, `scanProject`) are unchanged; use the exported `from*`
adapters to build the envelope in code.

### CAP best-practices audit

`audit` is a local, read-only scan of a CAP Node.js project against the
[SAP CAP best practices](https://cap.cloud.sap/docs/node.js/best-practices). It
works like Lighthouse: one command, a 0–100 score, category breakdowns, stable
finding IDs, fixes, documentation links and a self-contained HTML report.

```bash
npx btp-health-check audit .
npx btp-health-check audit . --format html --output cap-audit.html
npx btp-health-check audit . --format json --min-score 90
npx btp-health-check audit . --category dependencies,security --fail-on warn
```

| Category         | Weight | What it checks                                                                |
| ---------------- | -----: | ----------------------------------------------------------------------------- |
| Dependencies     |     20 | `@sap/cds` declaration, caret ranges, lockfile, CAP major and Node.js support |
| Security         |     25 | Helmet, CSP, CSRF, CORS and authentication configuration                      |
| Availability     |     15 | `/health` and optional readiness signals                                      |
| Error handling   |     15 | crash-only behaviour, empty catches and preservation of error origins         |
| Data correctness |     15 | `req.timestamp`, Decimal/Int64 arithmetic and custom `$count` support         |
| Project hygiene  |     10 | private configuration, tests, CI and MTA deployment descriptor                |

Each applicable check is scored as `pass=1`, `warn=0.5` or `fail=0`; `info` and
`skip` findings do not affect the score. The overall score is the weighted
average of the applicable categories. The scan is static: it makes no network
calls, reads no credentials and writes nothing to the project. `--fail-on`
defaults to `fail`; `--min-score` adds an explicit CI quality gate. The check
catalog and scoring rules are in
[`docs/05-reference/AUDIT.md`](docs/05-reference/AUDIT.md).

### OData contract diff

Compares two EDMX V2/V4 documents and classifies each change as `breaking`,
`risky` or `compatible`.

```bash
npx -p @sanjay-sde/btp-health-check odata-contract-diff \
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
v3 audit events, process stats and the remote process command/`NODE_OPTIONS`; it
distinguishes a **container OOM** (exit 137) from a **V8 heap OOM** (exit 134 or
the V8 fatal line), because the fixes are opposite. `cf logs --recent` is the
only text source, and it is anchored and redacted. Saved `cf app`, `cf events`
and log files can still be passed with `--app-text`, `--events` and `--logs` for
offline analysis.

### Cloud Foundry app and space assessment

`app` is a read-only, one-shot assessment of a deployed app: state, instances,
process stats, memory/disk usage, crash classes, heap-vs-quota, health check,
`NODE_ENV`, Node.js end of life, stack, SSH, bindings, service operations,
routes (optionally probed), plaintext secret names, staging builds, failed
tasks, CPU/log-rate pressure, sidecars, readiness and changes before a crash.
The latest deployment is included as well.

```bash
npx btp-health-check app my-app
npx btp-health-check app my-app --env prod --project . --probe --format markdown
npx btp-health-check space --deep --format json
npx btp-health-check cf record my-app --out ./my-app-bundle
npx btp-health-check app my-app --from ./my-app-bundle --format text
```

Every report starts with the API endpoint, org and space so QA cannot be
mistaken for PROD. `--from` replays a redacted bundle recorded by `cf record`
and never calls Cloud Foundry. `destination --app my-app` loads the
`destination`, `connectivity` and XSUAA credentials from the deployed app
instead of a service key.

### Read-only CF command parity

`btp-health-check cf <command>` mirrors the read-only `cf` commands developers
use for debugging. Every command starts with the target, returns the v1
envelope and supports `--format`, `--output`, `--from <bundle>` and `--space`.

```bash
btp-health-check cf target
btp-health-check cf whoami
btp-health-check cf apps
btp-health-check cf app my-app
btp-health-check cf env my-app
btp-health-check cf events my-app
btp-health-check cf logs my-app --errors
btp-health-check cf services
btp-health-check cf service my-db
btp-health-check cf service-keys my-db
btp-health-check cf routes
btp-health-check cf tasks my-app
btp-health-check cf builds my-app
btp-health-check cf droplets my-app
btp-health-check cf packages my-app
btp-health-check cf revisions my-app
btp-health-check cf sidecars my-app
btp-health-check cf manifest my-app
btp-health-check cf health-check my-app
btp-health-check cf stacks
btp-health-check cf buildpacks my-app
btp-health-check cf security-groups
btp-health-check cf quota
btp-health-check cf marketplace destination
btp-health-check cf get '/v3/apps?space_guids=<guid>'
```

Each command adds built-in findings instead of printing raw JSON: crash bursts,
failed deployers, failed staging, per-instance CPU/log-rate pressure, routes to
stopped apps, unused services, old service keys, private egress rules, quota
headroom and more. A 403 becomes a `skip` finding that names the role needed
instead of failing the whole report. `cf manifest` and `cf env` never print
secret values.

### Timeline and doctor

`cf timeline <app>` merges audit events, builds, droplets, tasks, process start
times and classified log lines into one chronological list. `--since 6h|24h|7d`
selects the window and "change before crash" is highlighted automatically.

`doctor <app>` is the one-shot root-cause report. It runs the app assessment,
`cf logs` analysis, timeline, memory explanation (only when crash evidence
exists) and destination discovery (best effort, never a probe). It returns
ranked `rootCauseCandidates` with confidence and supporting finding IDs, and
supports `--format llm` for pasting into an AI chat:

```bash
btp-health-check doctor my-app --format llm
btp-health-check cf timeline my-app --since 6h
```

### CF environment drift

```bash
npx btp-health-check snapshot my-app --out dev.json
npx btp-health-check snapshot my-app --out qa.json
npx btp-health-check drift dev.json qa.json --format html --output drift.html
```

Snapshots contain env variables, service bindings, plans and tags, routes,
process counts and memory, health checks, buildpacks/stack, app state, SSH,
`NODE_ENV`/`NODE_OPTIONS`, env-group names, the Node.js major and optional
destinations. Secret env values are stored as hashes so differences are still
visible without leaking values.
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
npx -p @sanjay-sde/btp-health-check cds-i18n-check . --langs de,fr --fail-on missing,duplicate
npx -p @sanjay-sde/btp-health-check cds-i18n-check . --format markdown --output i18n.md
```

Scans `.cds`, UI5 XML views and `manifest.json` for `{i18n>key}` usage, then
checks `.properties` and `.csv` bundles under `i18n/` and `_i18n/`. Reports
missing keys per language, unused keys, duplicates, extra keys and empty values.
`--no-fail` reports without failing CI.

### Dev users

The CLI lists configured mocked users:

```bash
npx -p @sanjay-sde/btp-health-check cds-dev-users --project .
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
| `readinessEndpoint`        | `string \| false`   | `false`               | Opt-in production-safe readiness route; returns only `{ status }`.                          |

Environment overrides: `BTP_HEALTH_CHECK_ENABLED`, `BTP_HEALTH_CHECK_DEV_USERS`,
`BTP_HEALTH_CHECK_HEALTH_ENDPOINT`, `BTP_HEALTH_CHECK_MEMORY_GUARD`,
`BTP_HEALTH_CHECK_MEMORY_INTERVAL_MS`, `BTP_HEALTH_CHECK_EXPOSE_HEALTH` and
`BTP_HEALTH_CHECK_READINESS_ENDPOINT`.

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
  auditCapProject,
  startMemoryGuard,
  listMockedUsers,
} from '@sanjay-sde/btp-health-check';

const audit = auditCapProject(process.cwd());
const diff = diffMetadataXml(baselineXml, currentXml);
const report = await diagnoseDestination('S4_BP', { userToken });
const i18n = checkI18n({ root: process.cwd() });
const guard = startMemoryGuard({ limitBytes: 512 * 1024 ** 2 });
```

The package root exposes all tools and types. CAP loads the plugin through
`@sanjay-sde/btp-health-check/cds-plugin`; the root API does not import `@sap/cds`.

## Security

- Read-only: every CF API call is a GET through `cf curl` and is checked against
  an allow-list in `src/cf/allowlist.ts`. The only non-GET CF command is
  `cf version`, `cf target` and `cf logs --recent`.
- No telemetry, no token persistence, no `--show-secrets` default.
- Secret-looking values are replaced with `‹redacted:sha256-prefix›`. Recorded
  bundles are redacted and scanned by a regression test for JWTs, PEM material,
  client secrets and credentials embedded in URLs.
- Dev user switching fails closed outside mocked/basic development profiles.
- `audit` reads local project files only; it does not call npm, the registry or BTP.
- Probes are opt-in, read-only by default and can be disabled with `--offline`.
- `app` and `space` summaries need SpaceAuditor; reading app env, the full
  process command, binding details, `cf record` and `destination --app` need
  SpaceDeveloper. `--probe` needs network access to the route; it does not
  modify the app.

## Symptom to command

| Symptom                                                      | Command                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Exit status 137 / out of memory                              | `btp-health-check memory explain my-app`                                        |
| Need to know whether the heap or the container hit the limit | `btp-health-check app my-app`                                                   |
| Destination returns 401/403/502/timeout                      | `btp-health-check destination S4_BP --probe`                                    |
| QA behaves differently from DEV                              | `btp-health-check snapshot my-app --out qa.json`, then `drift dev.json qa.json` |
| Is the deployment healthy?                                   | `btp-health-check app my-app --env prod --probe`                                |
| Weekly space hygiene                                         | `btp-health-check space --format markdown`                                      |
| Broken OData contract                                        | `btp-health-check odata old.xml new.xml --fail-on breaking`                     |
| Missing translations                                         | `btp-health-check i18n . --langs de,fr`                                         |
| Is the CAP project following best practices?                 | `btp-health-check audit . --min-score 90`                                       |

Local project checks in `scan` cover `xs-security.json` scopes,
`xs-app.json` route destinations/authentication/CSRF, MTA ↔ `cds.requires`
mismatches and Node.js engine EOL ranges. They are heuristics and never write
files.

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
| `npm run test:coverage`    | Unit coverage (80% statements/lines/functions) |

The integration test app lives in `test/app/` and proves that CAP auto-loads the
plugin, the user cookie changes the OData identity, logout forces anonymous
access and the health endpoint reports project state.

## Documentation

- `docs/01-canonical/AI_WIKI.md` — architecture and rationale
- `docs/05-reference/API.md` — exported API and configuration
- `docs/05-reference/CF_ASSESSMENT.md` — every CF check ID, fix and permission
- `docs/05-reference/RELEASE.md` — first npm release checklist
- `docs/AGENTS.md` — required research + plan workflow

## License

MIT. See [LICENSE](LICENSE).
