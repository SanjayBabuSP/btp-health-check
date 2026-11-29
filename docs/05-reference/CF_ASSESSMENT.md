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

## Permissions

| Command                                                                 | Read scope                                                                   | Typical role                                       |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------- |
| `app` (summary checks)                                                  | apps, processes, routes, stats, audit events, deployments, service instances | SpaceAuditor                                       |
| `app` (env, process command, SSH, binding details, `destination --app`) | env, full process, credential bindings                                       | SpaceDeveloper                                     |
| `space`                                                                 | space apps, processes, routes, service instances, quotas                     | SpaceAuditor                                       |
| `cf record`                                                             | same as `app`                                                                | SpaceDeveloper when env/binding details are needed |
| `--probe`                                                               | app route over HTTPS                                                         | network access, no CF role change                  |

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
