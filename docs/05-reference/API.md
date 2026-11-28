# Public API — btp-health-check

- Status: current
- Source: `src/main.ts`, `src/index.ts`, `src/config.ts`, `src/meta.ts`

## Entrypoints

| Entrypoint                      | Purpose                                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| package root                    | Programmatic API for all six tools                                                                                   |
| `btp-health-check/plugin`       | Same API barrel                                                                                                      |
| `btp-health-check/cds-plugin`   | CAP auto-discovery, loads root `cds-plugin.js`                                                                       |
| `btp-health-check/cli`          | Compiled CLI module                                                                                                  |
| `btp-health-check/package.json` | Package metadata                                                                                                     |
| bins                            | `btp-health-check`, `odata-contract-diff`, `cds-i18n-check`, `cf-node-memory-guard`, `cf-env-drift`, `cds-dev-users` |

## OData contract diff

| Export                                               | Type                             | Description                                   |
| ---------------------------------------------------- | -------------------------------- | --------------------------------------------- |
| `parseMetadataXml(xml)`                              | `(string) => ODataModel`         | Parse EDMX V2/V4.                             |
| `loadMetadata(input)`                                | `(string) => Promise<string>`    | Read a file or fetch an HTTP(S) metadata URL. |
| `expandType(type, namespace, aliases)`               | `(...) => string \| undefined`   | Expand aliases and collection wrappers.       |
| `diffModels(baseline, current, options?)`            | `(...) => DiffReport`            | Compare parsed models.                        |
| `diffMetadataXml(baselineXml, currentXml, options?)` | `(...) => DiffReport`            | Parse and compare two documents.              |
| `hasFindingsAtOrAbove(report, failOn)`               | `(...) => boolean`               | Apply `never`, `breaking`, `risky` or `any`.  |
| `summarizeDiff(findings)`                            | `(DiffFinding[]) => DiffSummary` | Count by severity.                            |
| `renderDiffReport(report, format)`                   | `(...) => string`                | `text`, `json`, `markdown` or `sarif`.        |
| `hasChanges(report)`                                 | `(DiffReport) => boolean`        | Any finding present.                          |

Types: `ODataModel`, `EntityTypeDefinition`, `EntitySetDefinition`,
`PropertyDefinition`, `NavigationPropertyDefinition`, `OperationDefinition`,
`ParameterDefinition`, `ODataVersion`, `DiffFinding`, `DiffOptions`,
`DiffReport`, `DiffSeverity`, `DiffSummary`, `FailOn`, `DiffFormat`.

## Destination diagnosis

| Export                                                                  | Type                                   | Description                                                |
| ----------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------- |
| `loadBindings(options?)`                                                | `(...) => Promise<BindingCollection>`  | Load VCAP_SERVICES, service keys, CAP private config, env. |
| `parseBindingSource(text, label?)`                                      | `(...) => BindingCollection`           | Parse one JSON/CF-env source.                              |
| `findService(bindings, matcher)`                                        | `(...) => ServiceBinding \| undefined` | Name/label/tag lookup.                                     |
| `findDestinationBinding`, `findConnectivityBinding`, `findXsuaaBinding` | `(...) => ServiceBinding \| undefined` | Common binding lookups.                                    |
| `credentialValue(credentials, ...keys)`                                 | `(...) => string \| undefined`         | Read the first non-empty credential.                       |
| `diagnoseDestination(name, options?)`                                   | `(...) => Promise<DestinationReport>`  | Read-only check chain.                                     |
| `decodeJwt(token)`                                                      | `(string) => DecodedJwt`               | Decode without verification.                               |
| `inspectJwt(token, expectations?)`                                      | `(...) => JwtInspection`               | Expiry, zone, audience, scopes.                            |
| `explainError(message)`                                                 | `(...) => KnowledgeEntry \| undefined` | Knowledge-base lookup.                                     |
| `KNOWLEDGE_BASE`                                                        | `readonly KnowledgeEntry[]`            | Error patterns and fixes.                                  |
| `renderDestinationReport(report, format)`                               | `(...) => string`                      | `text`, `json`, `markdown`.                                |

`DiagnoseOptions`: `bindings`, `bindingSources`, `destinationJson`, `userToken`,
`probe`, `probeMethod`, `all`, `offline`, `showSecrets`, `fetchImpl`, `now`,
`timeoutMs`, `logger`.

## Memory guard

| Export                                    | Type                           | Description                             |
| ----------------------------------------- | ------------------------------ | --------------------------------------- |
| `detectMemoryLimit(options?)`             | `(...) => MemoryLimit`         | Env, cgroup v2, cgroup v1.              |
| `parseLimitValue(value)`                  | `(...) => number \| undefined` | Parse `max`, bytes, `512M`, `1G`.       |
| `maxOldSpaceSizeMb(execArgv?)`            | `(...) => number \| undefined` | Read `--max-old-space-size`.            |
| `recommendMemory(limitBytes?)`            | `(...) => recommendation`      | V8 and container recommendation.        |
| `sampleMemory(options?)`                  | `(...) => MemorySample`        | Current or injected process sample.     |
| `analyzeMemorySample(sample, options?)`   | `(...) => MemoryAnalysis`      | Threshold and native-memory findings.   |
| `parseCfApp(text)`                        | `(...) => CfAppInfo`           | Parse `cf app` output.                  |
| `explainCfCrash(options?)`                | `(...) => MemoryAnalysis`      | Explain 137/crash/V8-limit evidence.    |
| `renderMemoryAnalysis(sample?, analysis)` | `(...) => string`              | Terminal report.                        |
| `formatRecommendation(recommendation)`    | `(...) => string`              | One-line recommendation.                |
| `startMemoryGuard(options?)`              | `(...) => MemoryGuardHandle`   | Runtime sampler with optional snapshot. |

## CF drift

| Export                                  | Type                   | Description                                                         |
| --------------------------------------- | ---------------------- | ------------------------------------------------------------------- |
| `collectCfSnapshot(app, options?)`      | `(...) => CfSnapshot`  | Collect through `cf curl`, redacted.                                |
| `normalizeSnapshot(value)`              | `(...) => CfSnapshot`  | Validate saved snapshots.                                           |
| `cfCliRunner(args)`                     | `(...) => string`      | Default CF CLI runner.                                              |
| `compareSnapshots(left, right, rules?)` | `(...) => DriftReport` | Compare env, bindings, routes, processes, buildpacks, destinations. |
| `hasUnexpectedDrift(report)`            | `(...) => boolean`     | CI decision.                                                        |
| `renderDriftReport(report, format)`     | `(...) => string`      | `text`, `json`, `markdown`, `html`.                                 |

Snapshot shape: `CfSnapshot` with `schemaVersion: 1`, `app`, optional
`space`/`org`/`collectedAt`/`metadata`, `env`, `bindings`, `routes`,
`processes`, `buildpacks`, `stack`, `destinations`.

## i18n check

| Export                             | Type                        | Description                     |
| ---------------------------------- | --------------------------- | ------------------------------- |
| `parseProperties(text)`            | `(...) => ParsedProperties` | Java `.properties` parser.      |
| `parseCsv(text)`                   | `(...) => ParsedCsv`        | CAP/UI5 CSV text bundle parser. |
| `checkI18n(options?)`              | `(...) => I18nReport`       | Scan project and bundles.       |
| `parseIssueList(value)`            | `(...) => I18nIssue[]`      | Parse `--fail-on`.              |
| `failsOn(report, issues)`          | `(...) => boolean`          | CI decision.                    |
| `renderI18nReport(report, format)` | `(...) => string`           | `text`, `json`, `markdown`.     |

`I18nOptions`: `root`, `langs`, `defaultLang`, `ignore`.

## Dev users and health

| Export                                    | Type                                    | Description                            |
| ----------------------------------------- | --------------------------------------- | -------------------------------------- |
| `listMockedUsers(cds)`                    | `(...) => DevUser[]`                    | Read `cds.requires.auth.users`.        |
| `findDevUser(cds, id)`                    | `(...) => DevUser \| undefined`         | Find one user.                         |
| `isDevProfile(cds)`                       | `(...) => boolean`                      | Fail-closed profile check.             |
| `createDevUsersMiddleware(cds, options?)` | `(...) => RequestHandler`               | Cookie-to-Basic middleware and picker. |
| `installDevUsers(cds, app, options?)`     | `(...) => boolean`                      | Install when allowed.                  |
| `createHealthHandler(cds)`                | `(...) => RequestHandler`               | Project report handler.                |
| `installHealthEndpoint(cds, app, config)` | `(...) => boolean`                      | Install when allowed.                  |
| `scanProject(root, options?)`             | `(...) => Promise<ProjectHealthReport>` | i18n, model, memory and bindings.      |

Constants: `DEV_USER_COOKIE`, `ANONYMOUS_USER`, `USERS_ENDPOINT`,
`LOGOUT_ENDPOINT`.

## Configuration

| Field                      | Type                           | Default               | Behaviour                      |
| -------------------------- | ------------------------------ | --------------------- | ------------------------------ |
| `enabled`                  | `boolean`                      | `true`                | Master switch.                 |
| `devUsers`                 | `boolean`                      | `true`                | Dev user switcher.             |
| `healthEndpoint`           | `string \| false`              | `/-/btp-health-check` | Project report route.          |
| `memoryGuard`              | `boolean \| MemoryGuardConfig` | `false`               | Runtime sampler.               |
| `exposeHealthInProduction` | `boolean`                      | `false`               | Health endpoint in production. |

Precedence: `BTP_HEALTH_CHECK_*` env → `cds.requires.btpHealthCheck` →
`cds.btpHealthCheck` → defaults. Invalid values are ignored.

## Failure behaviour

- The CLI writes actionable messages to stderr and uses exit code 1 for tool
  failures or configured CI thresholds.
- A missing `dist/cds-plugin.js` throws a build instruction from `cds-plugin.js`
  instead of silently doing nothing.
- The dev user switcher and health endpoint fail closed in production.
- Destination and drift tools never print secrets by default.

## Security notes

- The package performs no writes to BTP or Cloud Foundry.
- Probes are read-only, opt-in and use the configured HTTP method (`GET` by
  default).
- No telemetry, token persistence or credential storage.
- Redaction uses a SHA-256 prefix so reports remain comparable.
