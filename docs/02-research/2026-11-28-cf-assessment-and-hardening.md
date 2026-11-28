# Research note — CF assessment layer and correctness hardening

- Date: 2026-11-28
- Author: AI agent
- Status: confirmed
- Related plan: `docs/03-plans/2026-11-28-cf-assessment-and-hardening.md`

## Question

Which review findings (F1–F10) are real, which Cloud Foundry v3 endpoints and
fields support a read-only assessment layer, and what evidence is required to
distinguish container OOM from V8 heap OOM without screen-scraping?

## Evidence

- Source 1: Cloud Foundry v3 API reference, version 3.180.0,
  <https://v3-apidocs.cloudfoundry.org/version/3.180.0/> (fetched 2026-11-28).
- Source 2: Tanzu EAR Cloud Controller API — List Service Credential Bindings,
  <https://developer.broadcom.com/xapis/tanzu-ear-cloud-controller-api/latest/v3/service_credential_bindings/get>
  (fetched 2026-11-28).
- Source 3: Cloud Foundry docs — Audit Events,
  <https://docs.cloudfoundry.org/running/managing-cf/audit-events.html>
  (fetched 2026-11-28).
- Source 4: CAP docs — Health Checks,
  <https://cap.cloud.sap/docs/guides/deploy/health-checks> (fetched 2026-11-28).
- Source 5: Node.js release schedule, <https://endoflife.date/nodejs>
  (checked 2026-11-28; dates below).
- Source 6: Cloud Foundry docs — application logging payloads and
  `Exited with status 137` examples.
- Source 7: repository source `src/drift/cf.ts`, `src/memory/analyze.ts`,
  `src/cli.ts`, `test/unit/drift.test.ts`, `test/unit/memory.test.ts`.

## Findings

### F1 — binding endpoint

- Finding, confidence: high. v3 has no `/v3/apps/:guid/service_bindings`
  endpoint. The replacement is
  `GET /v3/service_credential_bindings?app_guids={guid}`.
- `include=app,service_instance` is valid on that endpoint (source 2).
- The current code calls `tryJson` on the v2-style path and treats any JSON
  object as success, including `{ "errors": [...] }`, so bindings silently
  become an empty list. The unit test mocks the same wrong path.

### F2 — error bodies and pagination

- Finding, confidence: high. v3 list responses have
  `pagination.next.href`; clients must follow it. Error responses have
  `errors[]` with `code`, `title`, `detail`. Both v3 docs and the Broadcom
  reference show this shape.
- The current `tryJson` does not inspect either, so partial results and error
  bodies are accepted silently.

### F3/F5 — crash classification

- Finding, confidence: high. Exit status 137 is SIGKILL and is what CF reports
  for a container memory quota kill. Exit status 134 is SIGABRT, which is what a
  V8 fatal heap error produces. The V8 text is
  `FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of
memory`. These need opposite fixes.
- Finding, confidence: high. Substring matching `/137/` or `/oom/` over
  concatenated GUIDs, timestamps, ports and logs is unsafe. `137` appears in
  GUID fragments, milliseconds and byte counts; `oom` matches `room` and
  `zoom`. Classification must use numeric `exit_status` fields and anchored log
  lines.
- Finding, confidence: high. `audit.app.process.crash` is a valid audit event
  type (source 3). The v2/v3 crash payload shape includes `reason`,
  `exit_status`, `exit_description`, `index` and `instance_guid`; the same
  fields appear in the `app.crash` log payload example. The v3 audit event
  `data` object is generic, so consumers must read these fields defensively.

### F4 — CLI execArgv

- Finding, confidence: high. `process.execArgv` belongs to the CLI process, not
  the deployed app. The app's heap limit comes from the web process `command`
  (full command is available on the single-process endpoint for
  SpaceDeveloper) or from `NODE_OPTIONS` in the app env.

### F7 — service plans

- Finding, confidence: high. `?include=service_plan` is not a valid include on
  service instances. v3 supports `fields[service_plan]=name`; the response
  puts plans under `included.service_plans[]`. This is documented in the v3
  fields section and the service-instance field table.

### Endpoint verification table

| Pattern in brief                                                                                 | Verified? | Result                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/v3/service_credential_bindings?app_guids=…&include=service_instance`                           | yes       | valid; `include` accepts `app` and `service_instance`                                                                                                               |
| `/v3/service_instances/{guid}?fields[service_plan]=name`                                         | yes       | valid; plans in `included.service_plans[]`                                                                                                                          |
| `/v3/audit_events?target_guids=…&types=audit.app.process.crash&order_by=-created_at&per_page=20` | yes       | valid; `order_by` accepts `created_at`/`updated_at`, prefix `-` for descending                                                                                      |
| `/v3/apps/{guid}/processes` and `/v3/apps/{guid}/processes/{type}`                               | yes       | valid; list command may be redacted, single process exposes full command for SpaceDeveloper                                                                         |
| `/v3/processes/{guid}/stats`                                                                     | yes       | valid; returns `usage.mem`, `mem_quota`, `usage.disk`, `disk_quota`, `uptime`, `state`                                                                              |
| `/v3/apps/{guid}/routes`                                                                         | yes       | valid                                                                                                                                                               |
| `/v3/apps/{guid}/droplets/current`                                                               | yes       | valid; `GET /v3/apps/:guid/droplets/current`                                                                                                                        |
| `/v3/apps/{guid}/ssh_enabled`                                                                    | yes       | valid; returns `{ enabled, reason }`                                                                                                                                |
| `/v3/apps/{guid}/features`                                                                       | yes       | valid; feature list includes `ssh`                                                                                                                                  |
| `/v3/apps/{guid}/env`                                                                            | yes       | valid; returns `environment_variables`, `staging_env_json`, `running_env_json`, `system_env_json`, `application_env_json`                                           |
| `/v3/spaces/{guid}`, `/v3/spaces?names=…`                                                        | yes       | valid                                                                                                                                                               |
| `/v3/organizations/{guid}`, `/v3/organizations?names=…`                                          | yes       | valid                                                                                                                                                               |
| `/v3/space_quotas/{guid}`, `/v3/organization_quotas/{guid}`                                      | yes       | valid; quota fields are `apps.total_memory_in_mb`, `apps.total_instances`, `services.total_service_instances`, `services.total_service_keys`, `routes.total_routes` |
| `/v3/routes?space_guids=…`, `/v3/routes/{guid}/destinations`                                     | yes       | valid                                                                                                                                                               |
| `/v3/domains?…`                                                                                  | yes       | valid                                                                                                                                                               |
| `/v3/deployments?app_guids=…`                                                                    | yes       | valid; status value is `ACTIVE`/`FINALIZED`; reasons are `DEPLOYING`, `PAUSED`, `CANCELING`, `DEPLOYED`, `CANCELED`, `SUPERSEDED`                                   |
| `/v3/service_credential_bindings/{guid}/details`                                                 | yes       | valid; returns binding credentials. SpaceDeveloper is normally required; SpaceAuditor cannot read details                                                           |
| `/v3/environment_variable_groups/{running\|staging}`                                             | yes       | valid; returns group `var` names and values                                                                                                                         |

### Corrections to the brief

- The brief says deployment `FAILED`. v3 deployment reasons have no `FAILED`
  value; the failure-adjacent values are `CANCELED` and `SUPERSEDED`. The
  assessment warns on `CANCELED` and reports `SUPERSEDED` as info.
- The brief says `include=service_instance` on bindings is **(verify)**; it is
  valid. It does not return the service plan, so a follow-up service-instance
  `fields[service_plan]=name` query is still needed.
- The brief says `/(verify)/` on `/v3/apps/*/ssh_enabled`; it is valid and
  returns `{ enabled, reason }`. `/v3/apps/*/features` also exists and is useful
  as a fallback.
- CAP Node.js serves `/health` out of the box and returns `200 {status:'UP'}`
  (source 4). The health-check recommendation can use `/health` for CAP apps.

### Node EOL evidence

| Major | EOL date   | Status on 2026-11-28            |
| ----- | ---------- | ------------------------------- |
| 20    | 2026-04-30 | EOL                             |
| 22    | 2027-04-30 | maintenance; within 6 months    |
| 24    | 2028-04-30 | supported                       |
| 25    | 2026-06-01 | EOL (non-LTS)                   |
| 26    | 2029-04-30 | supported LTS (from 2026-10-27) |

Source: Node.js release schedule. The EOL table is data, not logic, and carries
the source URL and checked date.

### Memory recommendation evidence

- Observed process stats expose `usage.mem` per instance. The peak is real
  evidence, unlike a user-supplied RSS guess.
- V8 old space is not the whole container. Native memory, Buffers, code space
  and stacks do not count against `--max-old-space-size`.
- A 25–30% headroom above observed peak RSS is a conservative container size;
  75% of the container for the old space leaves room for everything else. This
  is a heuristic, not a platform guarantee, and is documented in the AI wiki.

## Measurements

| Case                                  | Observed                                                | Expected      | Delta                                |
| ------------------------------------- | ------------------------------------------------------- | ------------- | ------------------------------------ |
| A GUID containing `137` with no crash | old regex reports OOM; structured evidence reports none | no OOM        | fixed by structured/numeric matching |
| Log line `room temperature`           | old `/oom/` matches                                     | no OOM        | fixed by phrase matching             |
| Exit 137 with no heap limit           | container OOM                                           | container OOM | same verdict, new evidence           |
| Exit 134 with V8 fatal line           | heap OOM                                                | heap OOM      | new classification                   |
| Bindings via v3 path                  | old path returns error body → empty list                | non-empty     | fixed endpoint                       |

## Open unknowns

- Whether every CF landscape exposes the same set of audit event `data` fields.
  The classifier reads them defensively and falls back to logs.
- Whether the destination binding details endpoint returns
  `{ credentials: ... }` or the credentials object directly on every landscape.
  The implementation accepts both shapes.
- How reliably the droplet buildpack `detect_output` contains a Node version.
  The implementation records what it finds and says `unknown` otherwise.

## Conclusion

The correctness fixes are safe and required: replace the v2-style binding path,
parse v3 error bodies, follow pagination, and classify crashes from numeric
`exit_status` plus anchored log lines. The assessment layer can be built from
the verified v3 endpoints above. The only text parser that remains is
`cf logs --recent`; it is anchored and redacted. The deployment and Node EOL
details differ slightly from the brief and are recorded above.
