# Public API — btp-health-check

- Status: current
- Source: `src/main.ts`, `src/index.ts`, `src/config.ts`, `src/meta.ts`
- npm package: `@sanjay-sde/btp-health-check`. The tool, CLI bins and report
  `tool` field stay `btp-health-check`.

## Entrypoints

| Entrypoint                                           | Purpose                                                                                                              |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| package root                                         | Programmatic API for all tools                                                                                       |
| `@sanjay-sde/btp-health-check/plugin`                | Same API barrel                                                                                                      |
| `@sanjay-sde/btp-health-check/cds-plugin`            | CAP auto-discovery, loads root `cds-plugin.js`                                                                       |
| `@sanjay-sde/btp-health-check/cli`                   | Compiled CLI module                                                                                                  |
| `@sanjay-sde/btp-health-check/schema/report.v1.json` | JSON Schema (draft 2020-12) for the report envelope                                                                  |
| `@sanjay-sde/btp-health-check/package.json`          | Package metadata                                                                                                     |
| bins                                                 | `btp-health-check`, `odata-contract-diff`, `cds-i18n-check`, `cf-node-memory-guard`, `cf-env-drift`, `cds-dev-users` |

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

| Export                                    | Type                             | Description                                    |
| ----------------------------------------- | -------------------------------- | ---------------------------------------------- |
| `detectMemoryLimit(options?)`             | `(...) => MemoryLimit`           | Env, cgroup v2, cgroup v1.                     |
| `parseLimitValue(value)`                  | `(...) => number \| undefined`   | Parse `max`, bytes, `512M`, `1G`.              |
| `parseMaxOldSpaceSize(text)`              | `(...) => number \| undefined`   | Read `--max-old-space-size` from a command.    |
| `maxOldSpaceSizeMb(execArgv?)`            | `(...) => number \| undefined`   | Read `--max-old-space-size` from execArgv.     |
| `recommendMemory(limitBytes?)`            | `(...) => recommendation`        | V8 and container recommendation.               |
| `recommendMemoryFromPeak(peak, limit?)`   | `(...) => recommendation`        | 30% container headroom, 75% old space.         |
| `classifyCrashEvents(events)`             | `(...) => CrashClassification[]` | Container OOM, V8 heap OOM, app, health check. |
| `classifyCrashLogs(text)`                 | `(...) => CrashClassification[]` | Anchored log-line classification.              |
| `sampleMemory(options?)`                  | `(...) => MemorySample`          | Current or injected process sample.            |
| `analyzeMemorySample(sample, options?)`   | `(...) => MemoryAnalysis`        | Threshold and native-memory findings.          |
| `parseCfApp(text)`                        | `(...) => CfAppInfo`             | Offline `cf app` fallback parser.              |
| `explainCfCrash(options?)`                | `(...) => MemoryAnalysis`        | Structured evidence verdict and fix.           |
| `renderMemoryAnalysis(sample?, analysis)` | `(...) => string`                | Terminal report.                               |
| `formatRecommendation(recommendation)`    | `(...) => string`                | One-line recommendation.                       |
| `startMemoryGuard(options?)`              | `(...) => MemoryGuardHandle`     | Runtime sampler with optional snapshot.        |

`explainCfCrash` no longer reads the CLI's `process.execArgv`. Pass
`processCommand`, `nodeOptions`, `heapLimitMb`, `events` and `usage` from the
deployed app's evidence instead. `MemoryAnalysis` now includes `verdict`,
`evidence`, `crashes`, `observedPeakRssBytes`, `heapLimitMb` and
`heapLimitSource`.

## Cloud Foundry client and assessment

| Export                                                                       | Type                                       | Description                                                           |
| ---------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------- |
| `createCfClient(options?)`                                                   | `(...) => CfClient`                        | GET-only client with pagination, error bodies and redacted `getText`. |
| `CfApiError`, `friendlyCfError(error)`                                       | class/function                             | Typed CF failure and next action.                                     |
| `normalizeAllowedPath(path)`, `isAllowedPath(path)`, `allowedPathPatterns()` | functions                                  | GET-only path guard.                                                  |
| `assertAllowedCliArgs(args)`, `assertValidResourceName(name)`                | functions                                  | Non-curl CLI and resource-name guard.                                 |
| `createFixtureRunner(dir)`, `createRecordingRunner(options)`                 | functions                                  | Offline replay and redacted recording.                                |
| `runPreflight(options)`                                                      | `(...) => Promise<CfPreflightResult>`      | CLI v8 gate, target and token expiry.                                 |
| `readCfConfig`, `parseCfVersion`, `decodeTokenExpiry`                        | functions                                  | Config/token helpers.                                                 |
| `collectAppEvidence(client, target, name)`                                   | `(...) => Promise<CfAppEvidence>`          | All app evidence through v3.                                          |
| `collectSpaceEvidence(client, target, options?)`                             | `(...) => Promise<CfSpaceEvidence>`        | Space evidence and optional deep app evidence.                        |
| `assessApp(evidence, options?)`                                              | `(...) => Promise<CfAssessmentReport>`     | App checks.                                                           |
| `assessSpace(evidence, options?)`                                            | `(...) => Promise<CfAssessmentReport>`     | Space checks.                                                         |
| `renderCfAssessment(report, format?)`                                        | `(...) => string`                          | `text`, `json`, `markdown`, `sarif`.                                  |
| `failsCfAssessment(report, failOn?)`                                         | `(...) => boolean`                         | CI decision.                                                          |
| `recordAppBundle(options)`                                                   | `(...) => Promise<...>`                    | `cf record` implementation.                                           |
| `openFixtureBundle(dir)`                                                     | `(...) => { client, target, index }`       | `--from` implementation.                                              |
| `loadAppBindings(client, target, app)`                                       | `(...) => Promise<BindingCollection>`      | `destination --app` credentials.                                      |
| `loadAppDestinations(client, target, app)`                                   | `(...) => Promise<CfDestinationSummary[]>` | Best-effort destination proxy check.                                  |
| `nodeEolInfo`, `detectNodeMajor`                                             | functions                                  | Node.js EOL table and detection.                                      |
| `readProjectRequirements(root)`                                              | `(...) => CfProjectRequirements`           | `mta.yaml` and `package.json` cross-check.                            |

`CfCheck` uses `pass`, `warn`, `fail`, `info` and `skip`; every check has a
stable ID and a docs anchor from `docs/05-reference/CF_ASSESSMENT.md`.

## CF inspector

| Export                        | Type                   | Description                                                                                                                                                                                                                                                                                               |
| ----------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createCfInspector(options?)` | `(...) => CfInspector` | Read-only parity commands over v3 GETs.                                                                                                                                                                                                                                                                   |
| `CfInspector`                 | interface              | `target`, `whoami`, `apps`, `app`, `env`, `events`, `logs`, `services`, `service`, `serviceKeys`, `routes`, `tasks`, `builds`, `droplets`, `packages`, `revisions`, `sidecars`, `manifest`, `healthCheck`, `stacks`, `buildpacks`, `securityGroups`, `quota`, `marketplace`, `get`, `timeline`, `doctor`. |
| `CfInspectorOptions`          | interface              | `runner`, `from`, `space`, `client`, `target`, `accessToken`, `userGuid`, `homeDir`, `env`, `now`, `onWarning`.                                                                                                                                                                                           |

Every method returns the v1 `Report` envelope. The inspector is GET-only and
uses the same allow-list as the client. `getText` was added to `CfClient` for
the YAML/JSON manifest response and redacts the text before returning it.

## CF drift

| Export                                  | Type                           | Description                                                         |
| --------------------------------------- | ------------------------------ | ------------------------------------------------------------------- |
| `collectCfSnapshot(app, options?)`      | `(...) => Promise<CfSnapshot>` | Collect through `cf curl`, redacted.                                |
| `normalizeSnapshot(value)`              | `(...) => CfSnapshot`          | Validate saved snapshots.                                           |
| `cfCliRunner(args)`                     | `(...) => string`              | Default CF CLI runner.                                              |
| `compareSnapshots(left, right, rules?)` | `(...) => DriftReport`         | Compare env, bindings, routes, processes, buildpacks, destinations. |
| `hasUnexpectedDrift(report)`            | `(...) => boolean`             | CI decision.                                                        |
| `renderDriftReport(report, format)`     | `(...) => string`              | `text`, `json`, `markdown`, `html`.                                 |

Snapshot shape: `CfSnapshot` with `schemaVersion: 1`, `app`, optional
`space`/`org`/`collectedAt`/`metadata`, `env`, `bindings`, `routes`,
`processes`, `buildpacks`, `stack`, `appState`, `sshEnabled`, `nodeEnv`,
`nodeOptions`, `healthChecks`, `envGroups`, `nodeVersion`, `destinations`.
`collectCfSnapshot` is asynchronous because the v3 client follows pagination.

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

| Export                                    | Type                                    | Description                                                                                    |
| ----------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `listMockedUsers(cds)`                    | `(...) => DevUser[]`                    | Read `cds.requires.auth.users`.                                                                |
| `findDevUser(cds, id)`                    | `(...) => DevUser \| undefined`         | Find one user.                                                                                 |
| `isDevProfile(cds)`                       | `(...) => boolean`                      | Fail-closed profile check.                                                                     |
| `createDevUsersMiddleware(cds, options?)` | `(...) => RequestHandler`               | Cookie-to-Basic middleware and picker.                                                         |
| `installDevUsers(cds, app, options?)`     | `(...) => boolean`                      | Install when allowed.                                                                          |
| `createHealthHandler(cds)`                | `(...) => RequestHandler`               | Project report handler.                                                                        |
| `installHealthEndpoint(cds, app, config)` | `(...) => boolean`                      | Install when allowed.                                                                          |
| `scanProject(root, options?)`             | `(...) => Promise<ProjectHealthReport>` | i18n, model, memory, bindings and local checks; `memorySample` injects a deterministic sample. |
| `runLocalChecks(root, options?)`          | `(...) => LocalCheck[]`                 | XS/MTA/Node project heuristics.                                                                |
| `createReadinessHandler(cds)`             | `(...) => RequestHandler`               | Opt-in `{ status }` readiness route.                                                           |
| `installReadinessEndpoint(cds, app, cfg)` | `(...) => boolean`                      | Install when `readinessEndpoint` is set.                                                       |

Constants: `DEV_USER_COOKIE`, `ANONYMOUS_USER`, `USERS_ENDPOINT`,
`LOGOUT_ENDPOINT`. `ProjectScanOptions` is `{ cds?, memorySample? }`.

## CAP best-practices audit

| Export                                | Type                         | Description                                      |
| ------------------------------------- | ---------------------------- | ------------------------------------------------ |
| `auditCapProject(root, options?)`     | `(...) => AuditReport`       | Read-only CAP project audit with weighted score. |
| `resolveAuditCategories(categories?)` | `(...) => AuditCategoryId[]` | Validate and normalise a category filter.        |
| `renderAuditText(report)`             | `(AuditReport) => string`    | Lighthouse-style terminal report.                |
| `renderAuditMarkdown(report)`         | `(AuditReport) => string`    | Markdown category table and fixes.               |
| `renderAuditHtml(report)`             | `(AuditReport) => string`    | Self-contained HTML report.                      |

`AuditOptions`: `categories`, `now`. Types: `AuditReport`,
`AuditCategoryResult`, `AuditCategoryDefinition`, `AuditCategoryId`,
`AuditFinding`, `AuditFindingStatus`, `AuditCounts`, `AuditProjectSummary`.

The report exposes `score` (0–100), `status`, `categories`, `findings`,
`summary`, `project`, `warnings` and `durationMs`. `fromAuditReport` maps it to
the v1 envelope with `data.score`, `data.categories`, `data.project` and
`data.source`.

## Report envelope

Every CLI report command emits the same v1 envelope for `--format json`:

| Export                                                                                         | Type              | Description                        |
| ---------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------- |
| `fromAuditReport(report, options?)`                                                            | `(...) => Report` | CAP audit to envelope.             |
| `fromCfAssessment(report, options?)`                                                           | `(...) => Report` | App/space assessment to envelope.  |
| `fromDestinationReport(report, options?)`                                                      | `(...) => Report` | Destination diagnosis to envelope. |
| `fromI18nReport(report, options?)`                                                             | `(...) => Report` | i18n report to envelope.           |
| `fromDiffReport(report, options?)`                                                             | `(...) => Report` | OData diff to envelope.            |
| `fromDriftReport(report, options?)`                                                            | `(...) => Report` | CF drift to envelope.              |
| `fromMemoryAnalysis(analysis, options?)`                                                       | `(...) => Report` | Memory analysis to envelope.       |
| `fromProjectHealth(report, options?)`                                                          | `(...) => Report` | Local scan to envelope.            |
| `fromUsers(project, users, options?)`                                                          | `(...) => Report` | Mocked-user listing to envelope.   |
| `mergeReports(command, reports, options?)`                                                     | `(...) => Report` | Aggregate envelopes (`scan`).      |
| `summarizeReport(findings)`, `overallStatus(findings)`                                         | functions         | Count and derive status.           |
| `renderReport(report, format)`, `renderReportJson`, `renderReportText`, `renderReportMarkdown` | functions         | Shared renderers.                  |
| `renderSarif(report)`, `renderLlm(report)`                                                     | functions         | SARIF 2.1.0 and AI-chat Markdown.  |
| `packageVersion()`                                                                             | `() => string`    | Installed package version.         |

Types: `FindingStatus`, `ReportFinding`, `ReportSummary`, `Report<TData>`,
`AdapterOptions`, `ReportFormat`. `LLM_MAX_CHARS` is `6000`.

## Logs, timeline and doctor

| Export                                              | Type                            | Description                                         |
| --------------------------------------------------- | ------------------------------- | --------------------------------------------------- |
| `parseLogLine(line)`, `parseLogLines(text)`         | functions                       | Structured `cf logs --recent` lines, redacted.      |
| `sourceFamily(source)`                              | `(string) => string`            | `RTR`, `APP/PROC/WEB`, `APP/TASK/<name>`, …         |
| `LOG_RULES`, `classifyLogs(lines)`                  | constants/functions             | Declarative classifier rule table.                  |
| `classificationToFinding(classification)`           | `(...) => ReportFinding`        | Rule match to finding, with destination delegation. |
| `parseRtr`, `parseRtrLines`, `analyzeRtr`           | functions                       | Router 5xx, p95 latency and 401/403 analysis.       |
| `createTimeline(input)`                             | `(...) => TimelineResult`       | Merge audit/build/droplet/task/process/log entries. |
| `rankRootCauses(findings, timeline, memory?, now?)` | `(...) => RootCauseCandidate[]` | Doctor candidate ranking with injectable clock.     |

Types: `LogRule`, `LogClassification`, `RtrEntry`, `TimelineEntry`,
`TimelineInput`, `TimelineResult`, `RootCauseCandidate`.

## Configuration

| Field                      | Type                           | Default               | Behaviour                        |
| -------------------------- | ------------------------------ | --------------------- | -------------------------------- |
| `enabled`                  | `boolean`                      | `true`                | Master switch.                   |
| `devUsers`                 | `boolean`                      | `true`                | Dev user switcher.               |
| `healthEndpoint`           | `string \| false`              | `/-/btp-health-check` | Project report route.            |
| `readinessEndpoint`        | `string \| false`              | `false`               | Production-safe readiness route. |
| `memoryGuard`              | `boolean \| MemoryGuardConfig` | `false`               | Runtime sampler.                 |
| `exposeHealthInProduction` | `boolean`                      | `false`               | Health endpoint in production.   |

Precedence: `BTP_HEALTH_CHECK_*` env → `cds.requires.btpHealthCheck` →
`cds.btpHealthCheck` → defaults. Invalid values are ignored.

## Failure behaviour

- Exit code `0` means no findings at the configured threshold; `1` means
  findings at or above it; `2` means a usage or environment error (unknown
  flag, missing argument or file, invalid JSON, not logged in, CF CLI missing).
  Help and version exit `0`. CF errors use `friendlyCfError` (log in, resource
  not found, missing role).
- `app`/`space` exit 1 on `--fail-on fail` (default) or `--fail-on warn`.
- `audit` exits 1 on `--fail-on fail` (default), on `--fail-on warn` when a
  warning exists, or when the score is below `--min-score`.
- CLI JSON output is the v1 envelope (`schemaVersion: 1`), not the native
  report object. Text and Markdown keep the native renderers. `--json` is a
  hidden deprecated alias on `memory`, `users` and `scan` and prints a warning
  to stderr. `--format llm` is capped at `LLM_MAX_CHARS` (6000).
- `cfCliRunner` and the fixture runners call `assertAllowedCliArgs`; only
  `cf version`, allow-listed `cf curl` GETs and `cf logs <app> --recent` can be
  executed. App/space names starting with `-`, whitespace or control characters
  are rejected.
- A missing `dist/cds-plugin.js` throws a build instruction from `cds-plugin.js`
  instead of silently doing nothing.
- The dev user switcher and health endpoint fail closed in production.
- Destination and drift tools never print secrets by default.

## Security notes

- The package performs no writes to BTP or Cloud Foundry. Every CF call is a
  GET through the allow-list in `src/cf/allowlist.ts`; `cf version`,
  `cf target` config reads and `cf logs --recent` are the only other commands.
- Probes are read-only, opt-in and use the configured HTTP method (`GET` by
  default).
- No telemetry, token persistence or credential storage.
- Redaction uses a SHA-256 prefix so reports remain comparable.
