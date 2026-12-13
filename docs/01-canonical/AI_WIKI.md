# AI Wiki — btp-health-check (source of truth)

This file is the **authoritative explanation of why this package is the way it
is**. Source code intentionally contains only TSDoc, `TODO(template):` markers
where relevant, and the logic itself. If you change code, update this file in the
same change.

## 0. Mandatory protocol for AI agents and maintainers

1. **Read this file before editing any code.** Also read
   [`docs/AGENTS.md`](../AGENTS.md), [`docs/05-reference/API.md`](../05-reference/API.md)
   and the root [`README.md`](../../README.md).
2. **Code contains no explanatory inline comments.** Put explanations here.
   TSDoc on exported API is the exception.
3. **Every code change must update this file:** describe _what_ changed and
   _why_, and add a dated entry to §9.
4. **Verify before finishing:** see §8. All commands must pass.

## 1. Purpose and scope

`btp-health-check` is an all-in-one diagnostic package for SAP BTP, CAP and
Cloud Foundry developers. It is published on npm as
`@sanjay-sde/btp-health-check`; the tool, CLI bins, report `tool` value, schema
`const`, CDS config key and log namespace stay `btp-health-check`. It turns
recurring debugging and quality jobs into one npm package with a CLI, a typed
library and a development-only CAP plugin:

| Tool                   | Family       | Responsibility                              |
| ---------------------- | ------------ | ------------------------------------------- |
| `odata-contract-diff`  | static       | EDMX V2/V4 contract changes                 |
| `destination`          | platform     | Destination auth/connectivity chain         |
| `cf-node-memory-guard` | runtime/CF   | exit-137 and container memory               |
| `cf-env-drift`         | platform/CF  | environment, bindings, routes, destinations |
| `cds-i18n-check`       | static       | translation bundle consistency              |
| `cds-dev-users`        | CAP dev loop | mocked user switching                       |
| `audit`                | static       | CAP best-practice score and fixes           |

The Cloud Foundry assessment layer adds the `app`, `space` and `cf record`
commands. They reuse the destination check shape and the same read-only rules.
The audit layer adds a Lighthouse-style, credential-free CAP project score.

Out of scope: writing BTP/CF configuration, storing or verifying credentials,
replacing the Cloud SDK, mutating destinations, and replacing runtime libraries.
All tools are read-only and redact secrets by default.

## 2. Repository map

| Path                    | Responsibility                                                                   |
| ----------------------- | -------------------------------------------------------------------------------- |
| `cds-plugin.js`         | CAP auto-discovery entrypoint; loads `dist/cds-plugin.js`                        |
| `src/cds-plugin.ts`     | CAP `bootstrap`/`served` wiring for dev users, health endpoint and memory guard  |
| `src/index.ts`          | Plugin-facing exports (installers, user helpers, health scan)                    |
| `src/main.ts`           | Public API barrel for all tools                                                  |
| `src/cli.ts`            | Commander CLI and per-tool bin aliases                                           |
| `src/config.ts`         | `PluginConfig`, defaults, validation, environment overrides                      |
| `src/meta.ts`           | Tool name, config key, log namespace, default endpoint; npm name is package.json |
| `src/types.ts`          | Shared CDS aliases and report/logger types                                       |
| `src/utils.ts`          | Records, redaction, byte/percent formatting, path globs                          |
| `src/odata/`            | EDMX parser, contract rules, renderers                                           |
| `src/destination/`      | Binding sources, JWT decoding, knowledge base, check chain                       |
| `src/memory/`           | cgroup detection, sampler, crash classification, CF analysis, renderer           |
| `src/drift/`            | CF snapshots, v3 collector, comparator, renderers                                |
| `src/cf/`               | Read-only v3 client, allow-list, preflight, evidence, assessment, record/replay  |
| `src/cf/inspect/`       | Read-only `cf` parity collectors, analyzers, inspector and text renderer         |
| `src/cli/cf-inspect.ts` | Commander wiring for the `cf <command>` parity group                             |
| `src/i18n/`             | Properties/CSV parsing, source scanning, checker, renderer                       |
| `src/audit/`            | CAP project discovery, best-practice checks, scoring and HTML/text renderers     |
| `src/dev-users/`        | Mocked user model and Express middleware                                         |
| `src/health/`           | Project scan and `/-/btp-health-check` endpoint                                  |
| `src/report/`           | Versioned report envelope, adapters, JSON/SARIF/LLM renderers                    |
| `schema/`               | Shipped JSON Schema for the report envelope                                      |
| `test/unit/`            | Pure module tests and mocked CAP runtime                                         |
| `test/integration/`     | Real in-process CAP server tests                                                 |
| `test/app/`             | Minimal CAP app with auth users, seed data and i18n bundles                      |
| `scripts/`              | Packaging, verification and template initialization                              |

### Where do I change X

| Change                | Start here                                       |
| --------------------- | ------------------------------------------------ |
| Contract diff rule    | `src/odata/diff.ts`                              |
| Destinations check    | `src/destination/diagnose.ts`                    |
| Error explanation     | `src/destination/knowledge.ts`                   |
| Memory recommendation | `src/memory/analyze.ts` / `src/memory/cgroup.ts` |
| Crash classification  | `src/memory/crash.ts`                            |
| CF allow-list         | `src/cf/allowlist.ts`                            |
| CF client/transport   | `src/cf/client.ts`                               |
| CF app checks         | `src/cf/assess.ts`                               |
| CF evidence/endpoints | `src/cf/evidence.ts`                             |
| CF report formats     | `src/cf/render.ts`                               |
| CF parity collectors  | `src/cf/inspect/`                                |
| CF parity CLI         | `src/cli/cf-inspect.ts`                          |
| CAP audit checks      | `src/audit/checks/`                              |
| CAP audit scoring     | `src/audit/score.ts`                             |
| CAP audit renderers   | `src/audit/render.ts`                            |
| Report envelope       | `src/report/types.ts`                            |
| Envelope adapters     | `src/report/adapters.ts`                         |
| SARIF/LLM renderers   | `src/report/render.ts`                           |
| Report schema         | `schema/report.v1.json`                          |
| CF snapshot fields    | `src/drift/cf.ts` / `src/drift/types.ts`         |
| i18n extraction       | `src/i18n/check.ts` / `src/i18n/properties.ts`   |
| Dev user switching    | `src/dev-users/middleware.ts`                    |
| Health endpoint       | `src/health/endpoint.ts`                         |
| Local project checks  | `src/local/xs.ts`                                |
| Readiness endpoint    | `src/health/readiness.ts`                        |
| CLI options           | `src/cli.ts`                                     |
| Plugin configuration  | `src/config.ts`                                  |
| Public exports        | `src/main.ts` / `src/index.ts`                   |

## 3. Runtime architecture

### Three entrypoints, one code base

1. **CAP plugin** — CAP resolves `@sanjay-sde/btp-health-check/cds-plugin` from
   the `exports` map, which loads the root `cds-plugin.js`, which requires
   `dist/cds-plugin.js`. That file imports `@sap/cds` and registers
   `bootstrap` and `served` listeners.
2. **CLI** — `dist/cli.js` is exposed under six bin names. Alias detection reads
   the invoked basename and injects the matching subcommand. The CLI never
   imports `@sap/cds`, so it works in any directory with Node ≥ 22.
3. **Library** — `dist/main.js` re-exports pure tools and types. Programmatic
   consumers can use the tools without CAP.

### CAP lifecycle

| Hook             | Action                                                                       |
| ---------------- | ---------------------------------------------------------------------------- |
| `bootstrap(app)` | Install dev-user middleware and health endpoint before services are mounted. |
| `served`         | Start the optional memory guard once.                                        |

The dev-user middleware is registered on the Express app before CAP's auth
middleware. It reads the `cds-dev-user` cookie and overwrites (or deletes) the
`Authorization` header, which makes user switching work even when the browser
caches HTTP Basic credentials. The special value `__anonymous__` forces
anonymous requests after logout.

**Fail-closed rule:** user switching activates only when `NODE_ENV` is not
production, `cds.env.production` is false, and the auth kind is `mocked`,
`mocked-auth`, `basic` or `basic-auth` (or unset in a development profile). The
health endpoint is disabled in production unless `exposeHealthInProduction` is
explicitly true.

### Tool boundaries

- **OData** — `fast-xml-parser` removes namespace prefixes and preserves
  attributes. Entity types, sets, operations and annotations are normalized to
  maps. Diff rules are deterministic and return `breaking`, `risky` or
  `compatible` findings.
- **Destinations** — bindings come from VCAP_SERVICES, service keys, CAP private
  config or the environment. The check chain is read-only: destination service
  token, Find Destination, property checks, optional JWT inspection, authTokens
  error surfacing, connectivity check and opt-in probe. Network access is
  injectable for tests; `--offline` plus `--destination-json` avoids all network
  calls.
- **Memory** — limits come from `MEMORY_LIMIT`, `MEMORY_AVAILABLE`,
  `VCAP_APPLICATION`, cgroup v2 (`memory.max`/`memory.current`) or cgroup v1.
  The runtime sampler warns at configurable ratios and can write a V8 heap
  snapshot (opt-in because snapshotting is itself memory-heavy). CF explanation
  now uses structured v3 evidence: audit event `exit_status` (137 = container
  OOM, 134 = V8 heap OOM), the remote process `command` and `NODE_OPTIONS`
  (never the CLI's own `execArgv`), `usage.mem` stats and anchored
  `cf logs --recent` lines. `cf app` text remains only as an offline fallback.
- **Drift** — snapshots are a documented JSON shape. Live collection uses the
  v3 client and never stores secret values (secret env values are hashed).
  Comparison covers env, bindings (with tags and plans), routes, processes,
  health checks, app state, SSH, `NODE_ENV`/`NODE_OPTIONS`, env-group names,
  Node major, buildpacks/stack and destinations. Expected differences are
  declared as path globs. `collectCfSnapshot` is async because pagination.
- **Logs, timeline and doctor** — `src/logs/parse.ts` turns
  `cf logs --recent` into `{timestamp, sourceType, sourceInstance, stream,
message}`; `src/logs/classify.ts` is a declarative rule table (OOM, module,
  port, network, TLS, HANA, XSUAA, CAP DB/service, CSRF, destination,
  unhandled rejection, log rate); `src/logs/rtr.ts` analyses router 5xx, p95
  latency and 401/403 bursts. `src/cf/timeline.ts` merges audit events, builds,
  droplets, tasks, process start times and logs into a stable chronological
  list with a change-before-crash finding. `src/cf/doctor.ts` ranks fail/warn
  findings by severity, recency, confidence, crash correlation and the memory
  verdict. `doctor` never probes a destination and only runs memory explain
  when crash evidence exists.
- **CF inspector** — `src/cf/inspect/` mirrors the read-only `cf` debugging
  commands. `createCfInspector` accepts a live runner, a recorded bundle or an
  injected client/target (tests). Every collector is a pure read over the
  GET-only client; analyzers return stable `cf.*`, `app.*`, `logs.*` and
  `space.*` finding IDs. Manifest text uses `CfClient.getText` and is redacted
  line by line. A 403 becomes a `skip` finding with `requires`. The CLI layer
  in `src/cli/cf-inspect.ts` only parses options, calls the inspector and
  renders.
- **CF assessment** — `src/cf/` is a read-only layer built on verified v3 JSON.
  Every path matches the GET-only allow-list before `cf curl` runs. The client
  detects `errors[]` bodies, follows `pagination.next` up to a safety cap and
  maps auth/not-found/role failures to a next action. `collectAppEvidence` and
  `collectSpaceEvidence` are separate from `assessApp`/`assessSpace`, so the
  checks are pure, testable and replayable from a recorded bundle.
- **i18n** — references are extracted from `.cds`, `.xml` and `manifest.json`
  with `{i18n>key}` and bare `i18n>key` patterns. Bundles are `.properties`
  (including continuations and escapes) and `.csv` text bundles under `i18n/` or
  `_i18n/`. Missing, unused, duplicate, extra and empty keys are reported with
  file/line.
- **Health endpoint** — combines i18n, model summary, runtime memory, a redacted
  binding summary and the local XS/MTA/Node checks. It never fetches
  destination content or tokens. The optional `readinessEndpoint` runs
  `SELECT 1` through `cds.db`, fails closed and returns only `{ status }` with
  status 200/503.
- **New checks** — app staging/tasks/CPU/log-rate/sidecars/readiness/recent
  change and space security-groups/blue-green headroom are pure functions over
  the evidence. `src/local/xs.ts` adds `local.xs-security-roles`,
  `local.xs-app-destinations`, `local.xs-app-auth`,
  `local.mta-cds-requires` and `local.node-engine`; they are heuristics and
  documented as such.
- **CAP audit** — `src/audit/` loads a CAP project without importing `@sap/cds`,
  runs deterministic checks in six weighted categories, and scores applicable
  checks (`pass=1`, `warn=0.5`, `fail=0`; `info`/`skip` excluded). It reuses the
  Node.js EOL table, never writes to the project and never makes network calls.
  `renderAuditText/Markdown/Html` are native renderers; `fromAuditReport` puts
  `score`, `categories`, `project` and `source` into `data`. The check catalog is
  `docs/05-reference/AUDIT.md`.
- **Report envelope** — `src/report/` is an output layer, not a replacement for
  the typed tools. `fromAuditReport`, `fromCfAssessment`, `fromDestinationReport`,
  `fromI18nReport`, `fromDiffReport`, `fromDriftReport`, `fromMemoryAnalysis`,
  `fromProjectHealth` and `fromUsers` map native reports into one v1 shape with
  stable finding IDs, statuses (`pass/warn/fail/info/skip`), cause, fix, docs,
  evidence, next steps, confidence, location and required role. JSON CLI output
  is this envelope; text and Markdown keep the native renderers. SARIF and LLM
  are generated from the envelope. The schema is shipped at
  `schema/report.v1.json` and validated in unit tests with Ajv 8 (dev-only).

### Configuration precedence

Highest first:

1. `BTP_HEALTH_CHECK_*` environment variables
2. `cds.requires.btpHealthCheck`
3. `cds.btpHealthCheck`
4. `DEFAULTS` (frozen)

Sections are validated field by field. Wrong types and non-object sections are
ignored. `memoryGuard` accepts a boolean or an object with `intervalMs`,
`warnAt`, `heapSnapshot` and `heapSnapshotPath`.

### Redaction

`isSecretName` matches password/secret/token/credential/certificate/keystore/API
key (`api-key`, `apikey`, `x-api-key`)/JWT/`sas`/`pwd`/connection-string names and
a key suffix (`storageKey`, `access-key`, `SIGNING_KEY`) without matching `keys`
or `keyboard`. `redactDeep` recursively replaces secret values with
`‹redacted:sha256-prefix›`, which keeps reports comparable without exposing
values. `redactText` replaces opaque `Bearer`, `Basic` and `x-api-key` values,
hashes embedded JWTs/PEM blocks in place (`‹redacted-jwt:sha256-prefix›`) so log
evidence such as `status 401 invalid_client` survives, and redacts a value
completely only when it is entirely a JWT or PEM block. Drift snapshots apply the
same rule, and destination `authTokens` values are hidden unless
`--show-secrets` is used.

## 4. CLI contract

| Command        | Aliases                | Exit code                                                |
| -------------- | ---------------------- | -------------------------------------------------------- |
| `odata`        | `odata-contract-diff`  | 1 when findings meet `--fail-on` (default `breaking`)    |
| `destination`  | —                      | 1 on overall `fail` unless `--no-fail`                   |
| `memory`       | `cf-node-memory-guard` | 1 for `status`/`explain` failures                        |
| `drift`        | `cf-env-drift`         | 1 on unexpected drift unless `--no-fail`                 |
| `snapshot`     | —                      | 1 on CF CLI/API failure                                  |
| `i18n`         | `cds-i18n-check`       | 1 when selected issue types are found                    |
| `users`        | `cds-dev-users`        | 0                                                        |
| `scan`         | —                      | 1 when the project, contract diff or CF assessment fails |
| `app`          | —                      | 1 on `--fail-on fail` (default) or `warn`                |
| `space`        | —                      | 1 on `--fail-on fail` (default) or `warn`                |
| `cf <command>` | —                      | 1 on findings at `--fail-on` (default `fail`)            |
| `cf record`    | —                      | 1 when recording fails                                   |
| `audit`        | —                      | 1 on `--fail-on` findings or score below `--min-score`   |

Every report command accepts `--format text|json|markdown|sarif|llm` and
`--output <file>`; drift and audit additionally accept `html`. Text and Markdown keep
the native renderers. JSON is the v1 envelope described in §3, SARIF 2.1.0
includes file/line locations where available, and `llm` is compact Markdown
capped at 6000 characters. `memory`, `users` and `scan` keep a hidden `--json`
alias that warns on stderr and maps to `--format json`. `snapshot` and
`cf record` are data collectors and keep their data-specific output.

Exit codes are separated once in `run()` and the top-level parser catch:
`0` means no findings at the `--fail-on` threshold, `1` means findings reached
the threshold, and `2` means a usage or environment error (unknown flag, missing
argument/file, invalid JSON, not logged in, CF CLI missing). Commander uses
`exitOverride()` so unknown flags do not exit with the findings code.
`cfCliRunner`, `tryRunner` and the fixture runners call
`assertAllowedCliArgs`, which permits only `version`, allow-listed `curl` GETs
and `logs <app> --recent`; app names starting with `-`, whitespace or control
characters are rejected before `execFileSync`. The `app` command no longer
accepts the ineffective `--no-logs` flag; log scraping is a `memory explain`
option.

`app` flags: `--format`, `--fail-on fail|warn`, `--env dev|qa|prod`,
`--project .`, `--probe`, `--from <bundle>`, `--space <name>`. `space` adds
`--deep`. `audit` flags: `--format`, `--fail-on fail|warn|none`,
`--min-score 0-100`, `--category <list>` and `--output`. `cf <command>` covers target, whoami, apps, app, env, events, logs, services,
service, service-keys, routes, tasks, builds, droplets, packages, revisions,
sidecars, manifest, health-check, stacks, buildpacks, security-groups, quota,
marketplace and get. `cf record <app> --out <dir>` writes redacted JSON plus
`index.json`; `--include` selects tasks, builds, packages, droplets, revisions,
sidecars, events and logs;
`app --from <dir>` replays it without the CF CLI. `destination --app <name>`
loads destination/connectivity/XSUAA credentials from the deployed app through
`/v3/service_credential_bindings/{guid}/details` (SpaceDeveloper).

## 5. Build and packaging contract

- TypeScript compiles `src/` to `dist/` with declarations and declaration maps.
  `module` and `moduleResolution` are `node16`; `package.json` stays
  `"type": "commonjs"`, so the emitted JavaScript is still CommonJS. This
  replaces the deprecated `moduleResolution: node` setting before TypeScript 7.
- The npm package is scoped as `@sanjay-sde/btp-health-check`. Only the npm
  name is scoped; the bins, report identity and CAP subpath keep the unscoped
  `btp-health-check` name.
- `main`/`types` point at `dist/main.js`/`dist/main.d.ts`.
- `exports` exposes `.`, `./plugin`, `./cds-plugin`, `./cds-plugin.js`, `./cli`
  and `./package.json`. CAP auto-discovery needs `./cds-plugin`.
- `bin` exposes `btp-health-check`, `odata-contract-diff`, `cds-i18n-check`,
  `cf-node-memory-guard`, `cf-env-drift` and `cds-dev-users`; all point at
  `dist/cli.js`.
- `@sap/cds` is an optional peer dependency; it must never become a runtime
  dependency.
- `files` ships `cds-plugin.js`, `dist/`, `schema/` and `CHANGELOG.md`; README
  and LICENSE are added by npm. `./schema/report.v1.json` is an exported
  subpath.
- `src/report/version.ts` reads the installed package version at runtime
  without importing `package.json` into the compiler graph.
- `src/cf/node-eol.json` is imported by `src/cf/node-eol.ts`; TypeScript copies
  imported JSON to `dist/`. It carries the source URL and checked date.
- `scripts/verify-package.mjs` checks the CLI, API exports, bin names and CAP
  subpath, plus the CF assessment and audit exports. `scripts/check-publishable.mjs` blocks template metadata and
  `YOUR_ORG` placeholders. `scripts/check-pack-size.mjs` enforces a 300 KB
  tarball budget (currently ~60 KB).

## 6. Testing strategy

| Level       | Location                | Purpose                                                           |
| ----------- | ----------------------- | ----------------------------------------------------------------- |
| Unit        | `test/unit/`            | Pure parsers, diff rules, checks, redaction, middleware           |
| Integration | `test/integration/`     | Real CAP server, auto-loaded plugin, user cookie, health endpoint |
| Coverage    | `npm run test:coverage` | Unit thresholds: 80% statements/lines/functions, 65% branches     |

New regression tests are named after the review finding in the test title:
`F3: GUIDs containing 137 and words like room do not trigger OOM`,
`F4: uses the remote process command, not the CLI execArgv`,
`F5: exit 134 is a V8 heap OOM and exit 137 is a container OOM`,
`F8: suggest uses the observed peak instead of a fixed multiplier`.
`test/unit/audit.test.ts` covers the clean and failing CAP fixtures, category
filtering, weighted score math, text/Markdown/HTML escaping and the non-CAP
rejection. `test/unit/cf-record.test.ts` asserts that every recorded path is
allow-listed and that the bundle contains no JWT, PEM, client secret or URL
credentials.
`test/unit/utils.test.ts` covers opaque bearer/basic/api-key redaction, the
extended secret-name patterns, and JWT/PEM redaction that keeps log evidence.
`test/unit/cf-client.test.ts` covers the CLI argument allow-list, traversal and
unsafe app/space names. `test/unit/cli-exit-codes.test.ts` spawns the built CLI
and asserts exit codes `0`, `1` and `2`, the JSON/SARIF/LLM envelope output and
the `--json` deprecation warning. `test/unit/report.test.ts` validates every
adapter output against `schema/report.v1.json`, checks CF evidence/next steps,
i18n SARIF locations and the LLM filter/cap.

The thresholds are lower than the original template baseline because this
package intentionally contains many defensive branches (missing bindings,
malformed JWTs, optional CF fields, offline modes) that are exercised by
integration or live tooling rather than unit tests. Core pure modules are above
85% statement coverage. `src/cli.ts` and `src/cds-plugin.ts` are thin adapters
and excluded from unit coverage; their behaviour is covered by the CLI smoke
tests and the integration suite.

`test/setup.ts` injects the package through `CDS_PLUGINS`; the integration app
configures `auth.kind=mocked`, two users, seed data and bilingual i18n bundles.
The integration suite proves plugin discovery, cookie-to-identity mapping,
logout, and the JSON health report.

## 7. Template lineage

This package was derived from `cap-js-plugin-template` on 2026-11-28 with
`npm run template:init -- --name btp-health-check --publish`. The template's
research/plan/decision records remain under `docs/02-research/`,
`docs/03-plans/` and `docs/04-decisions/` as provenance. The initializer and
its scripts are kept so the package can still be renamed if needed.

## 8. Verification

```bash
npm run format:check
npm run lint
npm run build
npm run test:unit
npm run test:integration
npm run test:coverage
npm run check:package
```

`npm run check:package` runs build, package verification, pack-size, publint and
Are the Types Wrong.

## 9. Change ledger

### 2026-12-13 — CAP best-practices audit and date-stable timeline/doctor

- Added `btp-health-check audit [root]`, a read-only Lighthouse-style CAP
  audit against `https://cap.cloud.sap/docs/node.js/best-practices`. Six
  weighted categories (dependencies 20, security 25, availability 15, error
  handling 15, data correctness 15, project hygiene 10) and 25 checks produce a
  0–100 score and actionable findings with CAP docs links.
- Added `src/audit/` project discovery, dependency/security/availability/error/
  data/hygiene checks, weighted scoring, text/Markdown/self-contained HTML
  renderers, `fromAuditReport` and the `auditCapProject` API. The scan is
  static, credential-free and network-free; `info`/`skip` findings do not affect
  the score.
- Added `--fail-on fail|warn|none`, `--min-score`, `--category`, `--format html`
  and the normal v1 envelope/`data.score` output. The check catalog is
  `docs/05-reference/AUDIT.md`.
- Fixed date-dependent timeline/doctor behaviour exposed by the 2026-12-13 test
  run: `buildTimeline` now honours `options.now`, and `rankRootCauses` accepts an
  injectable clock (used by `doctor`). This makes "change before crash" and
  recency ranking deterministic in tests.
- Made the health-scan test deterministic with the new `ProjectScanOptions`
  `memorySample` injection, so coverage runs cannot fail because the test
  process happens to be under memory pressure.
- Gated the release canary/publish jobs on the repository variable
  `NPM_TRUSTED_PUBLISHING=true`. This prevents every push from failing with
  `ENEEDAUTH` before the npm trusted publisher for `release.yml` exists; the
  release checklist documents the one-time `npm trust` and variable setup.
- Regression tests: `test/unit/audit.test.ts`, audit coverage in
  `test/unit/report.test.ts` and CLI smoke coverage in
  `test/unit/cli-exit-codes.test.ts`.

### 2026-11-29 — npm scope migration to `@sanjay-sde`

- Renamed the npm package from `btp-health-check` to
  `@sanjay-sde/btp-health-check` so it publishes under the `sanjay-sde` org.
  The unscoped `btp-health-check` was only published to the personal account on
  2026-11-28 and must be unpublished by the maintainer.
- Kept every runtime identity unscoped: `PLUGIN_NAME`, bin names, report `tool`
  value, schema `const`, `CONFIG_KEY`, `LOG_NAMESPACE` and the GitHub URLs built
  from `PLUGIN_NAME`.
- Updated the lockfile root name, README badges/install/import examples and the
  API entrypoint paths. `docs/05-reference/RELEASE.md` now documents the scoped
  trusted publisher (`npm trust github ... --allow-publish`) and the old-package
  unpublish deadline.
- Regression guard: existing unit and integration assertions on the unscoped
  `tool` value are unchanged and still pass.

### 2026-11-29 — Phase 4: staging, tasks, CPU, local XS/MTA and readiness

- App evidence now includes builds, tasks, sidecars and all-type audit events;
  space evidence includes security groups.
- Added `app.staging`, `app.tasks`, `app.cpu`, `app.log-rate`, `app.sidecars`,
  `app.readiness`, `app.recent-change`, `space.security-groups` and
  `space.blue-green-headroom`.
- Added `src/local/xs.ts` with five local checks, included in `scanProject`,
  the health endpoint and the v1 envelope.
- Added the opt-in `readinessEndpoint` config/plugin route; it checks `SELECT 1`
  and returns only `{ status }`.
- Regression tests: `test/unit/cf-assess.test.ts` (new CF checks),
  `test/unit/local.test.ts`, `test/unit/readiness.test.ts` and
  `test/unit/health.test.ts`.

### 2026-11-29 — Phase 3: structured logs, timeline and doctor

- Added `src/logs/parse.ts` (all source types, unparseable lines preserved,
  redacted), `src/logs/rtr.ts` (5xx, p95 latency, 401/403 bursts) and
  `src/logs/classify.ts` (declarative rules with cause/fix/next and destination
  knowledge delegation).
- Refactored `cf logs` to use the parser and classifier; added
  `cf timeline <app> --since` and top-level `doctor <app>`.
- `doctor` merges the app assessment, logs, events, timeline, builds, tasks,
  droplets and optional memory analysis, returns ranked
  `rootCauseCandidates`, never probes a destination and supports `--format llm`.
- Regression tests: `test/unit/logs.test.ts` (parser, RTR, every rule,
  timeline, ranking), plus timeline/doctor coverage in
  `test/unit/cf-inspect.test.ts`.

### 2026-11-29 — Phase 2: read-only CF command parity

- Added `src/cf/inspect/` with collectors and analyzers for apps, env, events,
  logs, services, routes, tasks, builds, packages, droplets, revisions,
  sidecars, manifests, health checks, stacks, buildpacks, security groups,
  quota, marketplace and raw allow-listed GETs.
- Added `createCfInspector`, `CfClient.getText`, optional CPU/entitlement/log
  rate/host/isolation fields and all-type audit events for `cf events`.
- Added `btp-health-check cf <command>` with text tables, the v1 envelope,
  SARIF/LLM output, `--from` replay, `--space`, `--env` and `--fail-on`.
  `cf record --include` records the new families through `redactForBundle`;
  logs are redacted before writing.
- Permission failures become `skip` findings with `requires` instead of
  aborting. New finding IDs and anchors are in `CF_ASSESSMENT.md`.
- Regression tests: `test/unit/cf-inspect.test.ts` (all commands, schema,
  analysis, redaction, permission skip, offline replay, text), extended
  `test/unit/cf-client.test.ts` (allow-list/traversal) and
  `test/unit/cf-record.test.ts` (new bundle families and leak scan).

### 2026-11-29 — Phase 1: versioned report envelope and shared renderers

- Added `src/report/` with `Report`, `ReportFinding` and the v1 adapters for
  CF, destination, i18n, OData, drift, memory, project health and users, plus
  `mergeReports` for `scan`.
- CLI JSON output is now the envelope. Text and Markdown keep the native
  renderers. `--format` adds `sarif` and `llm` where missing; `--output` works
  on `memory`, `users` and `scan`; `--json` is hidden and deprecated.
- Added `renderSarif` (file/line locations, stable rule IDs) and `renderLlm`
  (failing/warning only, 6000-character cap) and a generic Markdown/text
  fallback for tools without their own renderer.
- CF and destination checks now carry evidence and follow-up commands; crash
  and heap evidence include `count24h`, `lastAt`, `exitStatuses`,
  `maxOldSpaceMb`, `quotaMb` and `ratio`.
- Added `schema/report.v1.json` (draft 2020-12), shipped and exported as
  `btp-health-check/schema/report.v1.json`. Ajv 8 is a dev-only dependency.
- `feat!:` breaking change: CLI JSON consumers must read `findings` instead of
  the native `checks`/`findings` shape. Release-please derives the CHANGELOG
  entry from the commit message.
- Regression tests: `test/unit/report.test.ts` (schema validation for every
  adapter, CF evidence/next, i18n SARIF, LLM filter/cap, schema rejection) and
  `test/unit/cli-exit-codes.test.ts` (envelope formats and warning).

### 2026-11-29 — Phase 0: correctness and safety fixes

- `redactText` now redacts opaque `Bearer`/`Basic`/`x-api-key` values and
  replaces embedded JWTs/PEM blocks with a hashed in-place marker instead of
  discarding the whole log line, so evidence such as `401 invalid_client`
  survives. Whole-value redaction remains for values that are entirely a
  JWT/PEM block.
- `isSecretName` covers hyphenated API keys, `sas`, `pwd`, connection strings
  and a safe key suffix; `keys` and `keyboard` stay non-secret.
- Added `assertAllowedCliArgs` (version, allow-listed curl GETs, `logs <app>
--recent`) and `assertValidResourceName`. The live runner, recording runner,
  fixture runner, `tryRunner`, preflight and evidence collector use them.
- Separated exit codes: `0` no findings, `1` findings, `2` usage/environment
  errors. Commander uses `exitOverride()`; README documents the contract.
- Removed the `destination` self-named alias, removed the ineffective
  `app --no-logs` flag, and updated the README/wiki tool tables.
- Deep-linked every destination knowledge entry to the new
  `destination-auth`, `destination-connectivity` and `destination-mapping`
  anchors in `CF_ASSESSMENT.md`.
- Regression tests: `test/unit/utils.test.ts` (redaction and secret names),
  `test/unit/cf-client.test.ts` (CLI allow-list and names),
  `test/unit/cli-exit-codes.test.ts` (spawned CLI), and
  `test/unit/destination.test.ts` (knowledge anchors).

### 2026-11-28 — Phase 1: correctness fixes (F1–F10)

- Fixed F1 (bindings use `/v3/service_credential_bindings?app_guids=`), F2
  (error bodies and pagination), F7 (`fields[service_plan]=name`), F9 (snapshot
  runtime fields), F10 (Node >= 22; CI now tests Node 22 and 24 only).
- Rebuilt memory explanation around structured crash evidence: exit 137 is a
  container OOM, exit 134 / the V8 fatal line is a heap OOM. Removed the CLI's
  `process.execArgv` from the explain path (F4), anchored the only remaining
  text parser and documented the peak-RSS recommendation (F8).
- `memory suggest` now uses the peak from `/v3/processes/{guid}/stats` and a
  documented 30% container headroom / 75% old-space rule.
- Fixed README `npx <alias>` claims (F6): use `npx -p btp-health-check <alias>`
  or `npx btp-health-check <subcommand>` until alias packages exist.
- Verified v3 endpoints against the 3.180.0 API docs and the Broadcom
  reference; deployment v3 has `CANCELED`/`SUPERSEDED`, not `FAILED`.

### 2026-11-28 — TypeScript Node16 module resolution

- Migrated `tsconfig.json` from `module: commonjs` + `moduleResolution: node`
  (node10) to `module: node16` + `moduleResolution: node16`. The package remains
  CommonJS through `"type": "commonjs"`; build, package verification and the
  emitted `dist/` are unchanged apart from the resolution mode. This removes
  the TypeScript 6/7 deprecation warning without `ignoreDeprecations`.

### 2026-11-28 — Release workflow bootstrap

- Enabled the repository setting that lets GitHub Actions create and approve
  pull requests; release-please can now open its release PR.
- The canary job checks whether the package exists on npm and skips publishing
  until the one-time bootstrap is done; the release job fails with an explicit
  bootstrap instruction instead of a misleading 404. npm trusted publishing
  requires an existing package, so the first version must be published manually
  and the trusted publisher configured (see `docs/05-reference/RELEASE.md`).
- Removed `registry-url` from `actions/setup-node` in the publish jobs. That
  option writes a dummy `NODE_AUTH_TOKEN` into `.npmrc`; npm then bypasses OIDC
  and the publish fails with a misleading 404. Release jobs must stay token-free
  so npm uses trusted publishing.

### 2026-11-28 — Phase 2: CF assessment layer

- Added `src/cf/`: GET-only allow-list, pagination/error-aware v3 client,
  preflight (CLI v8 and target/token expiry), app/space evidence collection,
  pure assessments, text/JSON/Markdown/SARIF renderers, redacted `cf record`
  bundles, fixture replay and `destination --app` credentials.
- Added `app`, `space`, `cf record` and `--from`; `scan --app/--space`
  aggregates local and CF checks with one exit code.
- Added app/space checks and docs anchors in
  `docs/05-reference/CF_ASSESSMENT.md`; recorded the decision in
  `docs/04-decisions/2026-11-28-cf-readonly-allowlist.md`.
- Added SpaceAuditor degradation: unreadable env, binding details and stats
  become `info` checks instead of false failures; `destination --app` explains
  the SpaceDeveloper requirement.

### 2026-11-28 — all-in-one diagnostic suite

- Initialized the package from `cap-js-plugin-template`.
- Replaced the demo service hook with CAP `bootstrap`/`served` installers for
  dev users, the health endpoint and the optional memory guard.
- Added six tools: OData contract diff, destination diagnosis, CF memory guard,
  CF drift, i18n check and mocked user switching.
- Added bin aliases, a Commander CLI, a typed public API and an optional
  `@sap/cds` peer.
- Added redaction, offline modes, read-only probes and secret-safe destination
  snapshots.
- Added unit coverage for parser, diff, destination, memory, drift, i18n,
  config, middleware and health, plus a CAP integration suite.
- Added bilingual i18n fixtures and mocked users to the test app.
- Updated README, API reference, research/plan notes and packaging verification.
