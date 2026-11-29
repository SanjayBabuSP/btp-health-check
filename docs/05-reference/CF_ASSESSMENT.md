# Cloud Foundry assessment reference

- Status: current
- Source: `src/cf/allowlist.ts`, `src/cf/evidence.ts`, `src/cf/assess.ts`

Every Cloud Foundry call is a `GET` through `cf curl`, except `cf version`,
`cf target` (read from the CLI config) and the opt-in `cf logs --recent` text
parser. Paths are checked against `src/cf/allowlist.ts` before the runner is
called. The client follows v3 pagination and turns `errors[]` bodies into
`CfApiError` with a friendly hint.

## Report shape

Each check has a stable ID, a status (`pass`, `warn`, `fail`, `info`, `skip`),
an optional severity, a cause, a fix and a docs link. The `docs` field points to
the anchor for the check ID below.

## App checks

### <a id="app.state"></a>`app.state`

- Source: `GET /v3/apps/{guid}`.
- `STARTED` passes; `STOPPED` warns (fails with `--env prod`).
- Fix: `cf start <app>` after checking the last deployment.

### <a id="app.instances-ha"></a>`app.instances-ha`

- Source: the web process `instances`.
- One instance warns because every restart or platform update causes downtime.
- Fix: scale to at least two instances for production.

### <a id="app.instance-health"></a>`app.instance-health`

- Source: `GET /v3/processes/{guid}/stats` and audit events.
- `CRASHED`/`DOWN` fails; all uptimes under 10 minutes with recent crash
  evidence fails as a restart loop.
- Fix: fix the crash or health check before increasing memory.

### <a id="app.memory-usage"></a>`app.memory-usage`

- Source: peak `usage.mem / mem_quota` across instances.
- Warn above 80%, fail above 90% (`--env prod`: 70% / 85%).
- Below 25% is info: over-provisioned (cost).

### <a id="app.disk-usage"></a>`app.disk-usage`

- Same thresholds as memory, applied to `usage.disk / disk_quota`.

### <a id="app.crashes"></a>`app.crashes`

- Source: `GET /v3/audit_events?types=audit.app.process.crash`.
- Container OOM (exit 137 / "out of memory") in the last 24 hours fails;
  OOM in the last 7 days warns; other crashes warn.
- Fix: run `btp-health-check memory explain <app>` to separate container OOM
  from V8 heap OOM.

### <a id="app.heap-vs-quota"></a>`app.heap-vs-quota`

- Source: `--max-old-space-size` in the web process `command` or `NODE_OPTIONS`.
- A heap limit at or above the container quota fails; above 90% warns.
- No limit on a container of 1 GB or more is info with the recommended value
  (75% of the quota). Buffers and native memory do not count against V8 old
  space.

### <a id="app.health-check"></a>`app.health-check`

- Source: the web process `health_check`.
- A `process` check warns; use `http` with the CAP `/health` endpoint. A missing
  or very long timeout is info.

### <a id="app.node-env"></a>`app.node-env`

- Source: `NODE_ENV` in user env, running env or staging env.
- Anything other than `production` warns; CAP enables development behavior,
  including mocked auth, outside the production profile.

### <a id="app.node-version"></a>`app.node-version`

- Source: `NODE_VERSION`/`NODEJS_VERSION`/`NODE_MAJOR_VERSION`, or the droplet
  buildpack `detect_output`.
- End-of-life fails; within 180 days of end of life warns; unknown is info.
- The EOL table is data in `src/cf/node-eol.json` with its source and checked
  date.

### <a id="app.stack"></a>`app.stack`

- Source: current droplet `stack`.
- `cflinuxfs3` fails; `cflinuxfs4` passes; unknown is info.

### <a id="app.ssh"></a>`app.ssh`

- Source: `GET /v3/apps/{guid}/ssh_enabled`.
- Enabled is info (warn with `--env prod`).

### <a id="app.bindings"></a>`app.bindings`

- Source: `GET /v3/service_credential_bindings?app_guids={guid}` and service
  instances with `fields[service_plan]=name`.
- Routes without an XSUAA/identity binding warn.
- A destination with `ProxyType=OnPremise` but no connectivity binding fails
  when the destination list was loaded with the app credentials.
- No connectivity binding when a destination exists warns in offline mode.

### <a id="app.service-ops"></a>`app.service-ops`

- Source: service instance `last_operation.state`.
- `failed` fails; `in progress` is info.

### <a id="app.routes"></a>`app.routes`

- Source: `GET /v3/apps/{guid}/routes`; optional `--probe` makes one GET per
  route (at most 10).
- No routes warns. A probe is reachable for 2xx/3xx/401/403; 404/5xx/timeout
  fails; other statuses warn.

### <a id="app.plaintext-secrets"></a>`app.plaintext-secrets`

- Source: user-provided environment variable **names**.
- Secret-looking names warn. Values are never printed. Move secrets to a
  user-provided service or the credential store.

### <a id="app.deployment"></a>`app.deployment`

- Source: `GET /v3/deployments?app_guids={guid}`.
- `CANCELED` warns; `SUPERSEDED` and `ACTIVE` are info; `DEPLOYED` passes.
  v3 has no `FAILED` deployment reason.

### <a id="app.project-bindings"></a>`app.project-bindings`

- Source: `mta.yaml` resources and `package.json` `cds.requires` with
  `--project`.
- A declared service without a matching binding warns. This is a heuristic, not
  a deployment guarantee.

## Space checks

### <a id="space.apps"></a>`space.apps`

- Counts by state. Crashed apps warn (fail with `--env prod`); stopped apps are
  info.

### <a id="space.instances"></a>`space.instances`

- Apps whose web process has one instance warn.

### <a id="space.stacks"></a>`space.stacks`

- Apps on `cflinuxfs3` fail.

### <a id="space.node-eol"></a>`space.node-eol`

- Apps on an end-of-life Node.js fail; near end of life warns.

### <a id="space.orphaned-services"></a>`space.orphaned-services`

- Service instances with zero app bindings and zero service keys are info, with
  a cost and credential-surface note.

### <a id="space.service-ops"></a>`space.service-ops`

- Failed `last_operation` fails; in-progress operations are info.

### <a id="space.unmapped-routes"></a>`space.unmapped-routes`

- Routes with no destination are info.

### <a id="space.service-keys"></a>`space.service-keys`

- More than two service keys per instance warns.

### <a id="space.quota"></a>`space.quota`

- App memory used versus the space `apps.total_memory_in_mb` and the
  organization usage summary versus the organization quota; 80% warns.

### <a id="space.deep"></a>`space.deep`

- `--deep` runs the full app assessment for each app (up to 50) and aggregates
  failures and warnings.

## Read-only `cf` parity commands

`btp-health-check cf <command>` mirrors the read-only `cf` debugging commands.
Each command uses the GET-only allow-list, starts with the target, returns the
v1 report envelope and supports `--format text|json|markdown|sarif|llm`,
`--output`, `--from <bundle>` and `--space`.

| Command              | Main GET endpoint(s)                      | Analysis                                              |
| -------------------- | ----------------------------------------- | ----------------------------------------------------- |
| `cf target`          | CLI config, `/v3/info`                    | token expiry, production-looking space                |
| `cf whoami`          | `/v3/roles`                               | roles and predicted permission skips                  |
| `cf apps`            | `/v3/apps`, `/v3/processes`, stats        | crashes, stopped apps, single instances, memory       |
| `cf app`             | app processes, stats, routes, droplet     | per-instance CPU, entitlement, log rate, uptime       |
| `cf env`             | `/v3/apps/:guid/env`                      | secret names, `NODE_ENV`, `NODE_OPTIONS`, VCAP labels |
| `cf events`          | `/v3/audit_events` (all types)            | crash bursts, changes before a crash                  |
| `cf logs`            | `cf logs <app> --recent`                  | OOM, network, auth and log-rate markers               |
| `cf services`        | service instances and credential bindings | failed operations, unbound instances, trial plans     |
| `cf service`         | instance, plan, offering, bindings        | last operation, bound apps, keys and key age          |
| `cf service-keys`    | credential bindings `type=key`            | key count and age, names only                         |
| `cf routes`          | routes, destinations, domains             | unmapped routes, routes to stopped apps               |
| `cf tasks`           | `/v3/apps/:guid/tasks`                    | FAILED deployers and `result.failure_reason`          |
| `cf builds`          | `/v3/builds?app_guids=`                   | FAILED staging with the build error                   |
| `cf droplets`        | `/v3/apps/:guid/droplets`                 | stack/buildpack change, deprecated stack              |
| `cf packages`        | `/v3/apps/:guid/packages`                 | FAILED/EXPIRED packages                               |
| `cf revisions`       | revisions and deployed revision           | deployed and recent revision                          |
| `cf sidecars`        | `/v3/apps/:guid/sidecars`                 | sidecar memory counted against the quota              |
| `cf manifest`        | `/v3/apps/:guid/manifest`                 | redacted text, plaintext secret names                 |
| `cf health-check`    | process `health_check` and readiness      | process checks, long timeouts, readiness              |
| `cf stacks`          | `/v3/stacks`                              | deprecated stack availability                         |
| `cf buildpacks`      | `/v3/buildpacks` (+ app droplet)          | pinned disabled/locked buildpack                      |
| `cf security-groups` | running/staging security groups           | empty groups and private egress                       |
| `cf quota`           | space/org quota and usage summary         | quota pressure and blue-green headroom                |
| `cf marketplace`     | offerings and plans                       | offering/plan availability                            |
| `cf get`             | any allow-listed GET                      | raw JSON, deep-redacted                               |

### Inspector finding IDs

- <a id="cf.target.token-expired"></a>`cf.target.token-expired` — the CF token
  is expired.
- <a id="cf.target.token-expiry"></a>`cf.target.token-expiry` — the token
  expires in under 10 minutes.
- <a id="cf.target.no-space"></a>`cf.target.no-space` — no org/space target.
- <a id="cf.target.production-space"></a>`cf.target.production-space` — the
  space name looks like production.
- <a id="cf.target.healthy"></a>`cf.target.healthy` — the target looks usable.
- <a id="cf.whoami.no-roles"></a>`cf.whoami.no-roles` — no roles returned.
- <a id="cf.whoami.roles"></a>`cf.whoami.roles` — role assignment summary.
- <a id="cf.whoami.limited-access"></a>`cf.whoami.limited-access` — no
  SpaceDeveloper/manager/admin, so some checks will skip.
- <a id="cf.apps.crashed"></a>`cf.apps.crashed` — apps with CRASHED/DOWN
  instances.
- <a id="cf.apps.stopped"></a>`cf.apps.stopped` — stopped apps.
- <a id="cf.apps.single-instance"></a>`cf.apps.single-instance` — apps with one
  instance.
- <a id="cf.apps.memory"></a>`cf.apps.memory` — apps at 85% memory or more.
- <a id="cf.apps.empty"></a>`cf.apps.empty` — no apps in the space.
- <a id="cf.app.instance-health"></a>`cf.app.instance-health` — crashed/down
  instances in one app.
- <a id="cf.app.stopped"></a>`cf.app.stopped` — the app is stopped.
- <a id="app.cpu"></a>`app.cpu` — CPU above the entitlement or 90% threshold.
- <a id="app.log-rate"></a>`app.log-rate` — log rate at 80% or more of the
  limit.
- <a id="app.readiness"></a>`app.readiness` — multi-instance prod process has
  no readiness check.
- <a id="cf.app.healthy"></a>`cf.app.healthy` — no app-level problem found.
- <a id="cf.env.node-options"></a>`cf.env.node-options` — `NODE_OPTIONS` is
  visible.
- <a id="cf.env.vcap-services"></a>`cf.env.vcap-services` — VCAP_SERVICES
  labels (values redacted).
- <a id="cf.env.healthy"></a>`cf.env.healthy` — no secret-looking names or
  non-production `NODE_ENV`.
- <a id="cf.events.crash-burst"></a>`cf.events.crash-burst` — three or more
  crashes in the last hour.
- <a id="cf.events.crashes"></a>`cf.events.crashes` — crashes in the last 24
  hours.
- <a id="cf.events.recent-change"></a>`cf.events.recent-change` — a change
  within 30 minutes before the latest crash.
- <a id="cf.events.empty"></a>`cf.events.empty` — no audit events.
- <a id="app.tasks"></a>`app.tasks` — a failed task/deployer.
- <a id="cf.tasks.in-progress"></a>`cf.tasks.in-progress` — pending/running
  tasks.
- <a id="cf.tasks.empty"></a>`cf.tasks.empty` — no tasks.
- <a id="cf.logs.empty"></a>`cf.logs.empty` — no recent log lines.
- <a id="cf.logs.unavailable"></a>`cf.logs.unavailable` — logs could not be
  read (skip).
- <a id="cf.permissions"></a>`cf.permissions` — a 403 was turned into a skip
  finding with the required role.
- <a id="logs.oom-container"></a>`logs.oom-container` — container OOM/137.
- <a id="logs.oom-v8"></a>`logs.oom-v8` — V8 heap OOM.
- <a id="logs.econnrefused"></a>`logs.econnrefused` — connection refused.
- <a id="logs.enotfound"></a>`logs.enotfound` — DNS failure.
- <a id="logs.etimedout"></a>`logs.etimedout` — network timeout.
- <a id="logs.xsuaa-jwt"></a>`logs.xsuaa-jwt` — JWT/401 failure.
- <a id="logs.log-rate-exceeded"></a>`logs.log-rate-exceeded` — log rate limit
  exceeded.
- <a id="logs.errors"></a>`logs.errors` — generic error lines.
- <a id="cf.services.failed-operation"></a>`cf.services.failed-operation` —
  failed service operations in the space.
- <a id="cf.services.in-progress"></a>`cf.services.in-progress` — operations in
  progress.
- <a id="cf.services.unbound"></a>`cf.services.unbound` — unbound instances
  without keys.
- <a id="cf.services.trial-plan"></a>`cf.services.trial-plan` — lite/trial/free
  plan in prod.
- <a id="cf.services.empty"></a>`cf.services.empty` — no service instances.
- <a id="cf.service.failed-operation"></a>`cf.service.failed-operation` — last
  operation failed for one instance.
- <a id="cf.service.keys"></a>`cf.service.keys` — more than two keys.
- <a id="cf.service.keys-old"></a>`cf.service.keys-old` — oldest key is over 90
  days old.
- <a id="cf.service.unbound"></a>`cf.service.unbound` — no bindings and no
  keys.
- <a id="cf.service.trial-plan"></a>`cf.service.trial-plan` — lite/trial/free
  plan in prod.
- <a id="cf.service.healthy"></a>`cf.service.healthy` — no service issue.
- <a id="cf.routes.stopped-app"></a>`cf.routes.stopped-app` — routes mapped
  only to stopped apps.
- <a id="cf.routes.empty"></a>`cf.routes.empty` — no routes.
- <a id="cf.builds.failed"></a>`cf.builds.failed` — latest build failed.
- <a id="cf.builds.in-progress"></a>`cf.builds.in-progress` — staging in
  progress.
- <a id="cf.builds.empty"></a>`cf.builds.empty` — no builds.
- <a id="cf.builds.repeated-failures"></a>`cf.builds.repeated-failures` —
  multiple failed builds.
- <a id="cf.packages.failed"></a>`cf.packages.failed` — FAILED/EXPIRED
  packages.
- <a id="cf.packages.empty"></a>`cf.packages.empty` — no packages.
- <a id="cf.droplets.changed"></a>`cf.droplets.changed` — stack/buildpack
  changed between droplets.
- <a id="cf.droplets.empty"></a>`cf.droplets.empty` — no droplets.
- <a id="cf.revisions.deployed"></a>`cf.revisions.deployed` — deployed revision
  summary.
- <a id="cf.revisions.recent"></a>`cf.revisions.recent` — a revision in the
  last 30 minutes.
- <a id="cf.revisions.empty"></a>`cf.revisions.empty` — no revisions.
- <a id="cf.sidecars.memory"></a>`cf.sidecars.memory` — sidecar memory counts
  against the container quota.
- <a id="cf.sidecars.empty"></a>`cf.sidecars.empty` — no sidecars.
- <a id="cf.health-checks.empty"></a>`cf.health-checks.empty` — no processes.
- <a id="cf.manifest.secrets"></a>`cf.manifest.secrets` — plaintext secret
  names in the manifest (values redacted).
- <a id="cf.stacks.deprecated"></a>`cf.stacks.deprecated` — cflinuxfs3 is still
  listed.
- <a id="cf.stacks.empty"></a>`cf.stacks.empty` — no stacks.
- <a id="cf.buildpacks.disabled"></a>`cf.buildpacks.disabled` — pinned
  buildpack is disabled/locked.
- <a id="cf.buildpacks.empty"></a>`cf.buildpacks.empty` — no buildpacks.
- <a id="cf.security-groups.none"></a>`cf.security-groups.none` — no running
  security groups.
- <a id="cf.security-groups.empty"></a>`cf.security-groups.empty` — a running
  group has no rules.
- <a id="cf.security-groups.private-egress"></a>`cf.security-groups.private-egress`
  — a private CIDR egress rule exists.
- <a id="cf.security-groups.empty-list"></a>`cf.security-groups.empty-list` —
  no security groups.
- <a id="app.staging"></a>`app.staging` — the latest build FAILED, including the
  build `error` and staging memory/disk hints.
- <a id="app.tasks"></a>`app.tasks` — a failed app task/deployer with
  `result.failure_reason`.
- <a id="app.sidecars"></a>`app.sidecars` — sidecar memory counts against the
  app/container quota.
- <a id="app.recent-change"></a>`app.recent-change` — a change event within 30
  minutes before the latest crash.
- <a id="space.security-groups"></a>`space.security-groups` — no running
  security groups, or a private egress rule is present.
- <a id="space.blue-green-headroom"></a>`space.blue-green-headroom` — free
  memory is below the largest app, so blue-green needs 2x is impossible.
- <a id="cf.quota.headroom"></a>`cf.quota.headroom` — quota headroom is
  sufficient.
- <a id="cf.marketplace.missing"></a>`cf.marketplace.missing` — requested
  offering is unavailable.
- <a id="cf.marketplace.found"></a>`cf.marketplace.found` — requested offering
  is available.
- <a id="cf.marketplace.trial-plan"></a>`cf.marketplace.trial-plan` — only
  trial/lite plans in production.
- <a id="cf.marketplace.empty"></a>`cf.marketplace.empty` — no offerings.
- <a id="logs.rtr-5xx"></a>`logs.rtr-5xx` — share of 5xx router responses, top
  paths and `x_cf_routererror` values.
- <a id="logs.rtr-slow"></a>`logs.rtr-slow` — p95 router response time above 5s
  (2s with `--env prod`).
- <a id="logs.rtr-401-403"></a>`logs.rtr-401-403` — 401/403 burst.
- <a id="logs.module-not-found"></a>`logs.module-not-found` — a required module
  is missing from the deployment.
- <a id="logs.port-binding"></a>`logs.port-binding` — port binding or health
  check failure.
- <a id="logs.tls"></a>`logs.tls` — TLS certificate validation failure.
- <a id="logs.hana-auth"></a>`logs.hana-auth` — HANA authentication failure.
- <a id="logs.hana-privilege"></a>`logs.hana-privilege` — HANA privilege error
  (SQL error 258).
- <a id="logs.hana-unreachable"></a>`logs.hana-unreachable` — HANA instance
  unreachable.
- <a id="logs.cap-no-service"></a>`logs.cap-no-service` — CAP service definition
  missing.
- <a id="logs.cap-db-missing"></a>`logs.cap-db-missing` — table missing; deploy
  not run or wrong schema.
- <a id="logs.csrf"></a>`logs.csrf` — CSRF token validation failed.
- <a id="logs.destination"></a>`logs.destination` — destination/backend failure,
  delegated to the destination knowledge base.
- <a id="logs.unhandled-rejection"></a>`logs.unhandled-rejection` — unhandled
  promise rejection or uncaught exception.
- <a id="cf.timeline.crashes"></a>`cf.timeline.crashes` — crashes in the
  selected timeline window.
- <a id="cf.timeline.change-before-crash"></a>`cf.timeline.change-before-crash` —
  a change within 30 minutes before the latest crash.
- <a id="cf.timeline.empty"></a>`cf.timeline.empty` — no timeline entries.
- <a id="doctor.root-cause"></a>`doctor.root-cause` — the top ranked root-cause
  candidate.
- <a id="doctor.destinations"></a>`doctor.destinations` — destinations visible to
  the app, or a skip when binding details are unreadable.

- <a id="cf.get.result"></a>`cf.get.result` — raw allow-listed GET result.

## Local project checks

These checks are credential-free, read-only and included in `scan`, the
`/-/btp-health-check` report and the v1 envelope. They are heuristics, not
deployment guarantees.

- <a id="local.xs-security-roles"></a>`local.xs-security-roles` — scopes used in
  `@requires` annotations but missing from `xs-security.json` fail; declared but
  unused scopes are info.
- <a id="local.xs-app-destinations"></a>`local.xs-app-destinations` — an
  `xs-app.json` route destination not declared in the MTA destination content
  fails.
- <a id="local.xs-app-auth"></a>`local.xs-app-auth` — `authenticationType:
none` on a non-public route warns; missing CSRF protection on a write route
  is info.
- <a id="local.mta-cds-requires"></a>`local.mta-cds-requires` — a `cds.requires`
  service without an MTA resource or with an implausible resource type warns.
- <a id="local.node-engine"></a>`local.node-engine` — an `engines.node` range
  that allows an end-of-life or near-end-of-life Node.js major warns.

## Permissions

| Command                                                                 | Read scope                                                                                                                   | Typical role                                                            |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `app` (summary checks)                                                  | apps, processes, routes, stats, audit events, deployments, service instances                                                 | SpaceAuditor                                                            |
| `app` (env, process command, SSH, binding details, `destination --app`) | env, full process, credential bindings                                                                                       | SpaceDeveloper                                                          |
| `space`                                                                 | space apps, processes, routes, service instances, quotas                                                                     | SpaceAuditor                                                            |
| `cf <command>`                                                          | same as `app`/`space`; roles, tasks, builds, packages, revisions, sidecars, stacks, buildpacks, security groups, marketplace | SpaceAuditor; `cf env`, `cf logs` and `cf manifest` need SpaceDeveloper |
| `cf record`                                                             | same as `app` plus the `--include` families                                                                                  | SpaceDeveloper when env/binding details are needed                      |
| `--probe`                                                               | app route over HTTPS                                                                                                         | network access, no CF role change                                       |

## Destination error anchors

The destination knowledge base links here so every explanation points at a
maintained page instead of a documentation root.

### <a id="destination-auth"></a>Destination authentication errors

Typical messages: `invalid_client`, `invalid_grant`, `unsupported grant type`,
`invalid audience`, `insufficient_scope`, `Invalid JWT`, `jwt expired`,
`401`, `403`, certificate expiration, and SAML assertion failures. Check the
XSUAA/destination service key, the destination `Authentication` type, the user
token audience and scopes, and rotate credentials after a service-key change.

### <a id="destination-connectivity"></a>Destination connectivity errors

Typical messages: `ECONNREFUSED`, `ENOTFOUND`, `ETIMEDOUT`, `502 Bad Gateway`,
`503 Service Unavailable`, Cloud Connector location mismatches, a down tunnel,
and principal propagation failures. Check the Cloud Connector access-control
mapping, the virtual host and port, the connectivity binding, and the backend
reachability.

### <a id="destination-mapping"></a>Destination property errors

Typical messages: `404 Not Found`, CSRF validation failures, and invalid
`sap-client` values. Check the destination name and subaccount/instance level,
the URL and path, the `sap-client` property, and whether the backend requires a
CSRF token for the request method.

## Formats and exit codes

- `--format text|json|markdown|sarif|llm`
- JSON is the versioned v1 report envelope (`schema/report.v1.json`); every
  check appears as a finding with cause, fix, docs, evidence and next steps.
- `llm` renders only failing and warning findings as compact Markdown, capped
  at 6000 characters.
- `--fail-on fail|warn` (default `fail`)
- Exit `0` when no findings reach the threshold, `1` when they do, and `2` for
  usage or environment errors (unknown flag, missing file, not logged in, CF
  CLI missing). Help and version exit `0`.
- Only `cf version`, allow-listed `cf curl` GETs and `cf logs <app> --recent`
  are executed. The runners reject every other command and unsafe app names.
