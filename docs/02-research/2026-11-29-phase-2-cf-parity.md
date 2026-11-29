# Research note — Phase 2 read-only CF command parity

- Date: 2026-11-29
- Author: opencode (agent)
- Status: confirmed with open unknowns
- Related plan: `docs/03-plans/2026-11-29-phase-2-cf-parity.md`

## Question

Which Cloud Foundry v3 GET endpoints and response fields are needed to mirror
the read-only parts of `cf target`, `cf apps`, `cf app`, `cf env`, `cf events`,
`cf logs`, `cf services`, `cf routes`, `cf tasks`, `cf builds`, `cf droplets`,
`cf packages`, `cf revisions`, `cf sidecars`, `cf manifest`, `cf stacks`,
`cf buildpacks`, `cf security-groups`, `cf quota` and `cf marketplace`, and
which fields are safe to rely on?

## Evidence

- Source 1: Cloud Foundry V3 API reference, `https://v3-apidocs.cloudfoundry.org/`
  (Apps, Processes, Packages, Builds, Droplets, Tasks, Revisions, Sidecars,
  Manifests, Services, Routes, Security Groups, Quotas, Marketplace, Roles).
- Source 2: `cloudfoundry-community/capi-openapi-spec`
  `docs/advanced-features.md`, which documents
  `GET /v3/apps/{guid}/tasks`, `GET /v3/apps/{guid}/revisions`,
  `GET /v3/apps/{guid}/manifest` and sidecars.
- Source 3: `cloudfoundry-community/capi-openapi-spec` `docs/core-resources.md`
  (`GET /v3/processes/{guid}/stats`, packages, builds, droplets).
- Source 4: the existing GET-only client/allow-list and the 0.3.0 assessment
  code, which already read `/v3/apps`, `/v3/apps/:guid/env`, processes, stats,
  routes, bindings, service instances, droplets/current, audit events,
  deployments, quotas and usage summaries.
- Source 5: `cf logs <app> --recent` is the only non-JSON source; it is already
  allow-listed by Phase 0.

## Endpoint ledger

| Feature         | Endpoint(s)                                                                                                  | Notes                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| target          | CLI config + `/v3/info`                                                                                      | Use existing `runPreflight`.                                                       |
| whoami          | `/v3/roles?user_guids=<id>&include=space,organization`                                                       | User id comes from the CF access-token payload (`user_id`); never print the token. |
| apps            | `/v3/apps?space_guids=`, `/v3/processes?space_guids=`, `/v3/processes/:guid/stats`                           | Reuse process stats parsing.                                                       |
| app             | `/v3/apps/:guid`, `/v3/apps/:guid/processes`, `/v3/processes/:guid/stats`, `/v3/apps/:guid/droplets/current` | Reuse `collectAppEvidence`.                                                        |
| env             | `/v3/apps/:guid/env`, env groups                                                                             | Secret values redacted; VCAP labels only.                                          |
| events          | `/v3/audit_events?target_guids=&order_by=-created_at`                                                        | No `types` filter for the new command.                                             |
| logs            | `cf logs <app> --recent`                                                                                     | Text; structured parser added in Phase 3.                                          |
| services        | `/v3/service_instances?space_guids=`, `/v3/service_credential_bindings`                                      | Plan name via `fields[service_plan]`.                                              |
| service         | `/v3/service_instances/:guid`, `/v3/service_plans/:guid`, `/v3/service_offerings/:guid`                      | Offering endpoint added.                                                           |
| service-keys    | `/v3/service_credential_bindings?type=key&service_instance_guids=`                                           | Names only.                                                                        |
| routes          | `/v3/routes?space_guids=`, `/v3/routes/:guid/destinations`, `/v3/domains`                                    | Domains are optional for display.                                                  |
| tasks           | `/v3/apps/:guid/tasks?order_by=-created_at`                                                                  | `result.failure_reason` is optional.                                               |
| builds          | `/v3/builds?app_guids=&order_by=-created_at`                                                                 | `error` and `state` optional.                                                      |
| droplets        | `/v3/apps/:guid/droplets`                                                                                    | Current droplet endpoint already exists.                                           |
| packages        | `/v3/apps/:guid/packages`                                                                                    | State/type.                                                                        |
| revisions       | `/v3/apps/:guid/revisions`, `/v3/apps/:guid/revisions/deployed`                                              | Deployed revision may be absent.                                                   |
| sidecars        | `/v3/apps/:guid/sidecars`                                                                                    | Memory/process types optional.                                                     |
| manifest        | `/v3/apps/:guid/manifest`                                                                                    | May return YAML, so the client needs a text GET; redact before output.             |
| health-check    | process `health_check` (and `readiness_health_check` when present)                                           | Readiness field is optional/newer; skip when absent.                               |
| stacks          | `/v3/stacks`                                                                                                 | Deprecated stack names are data-driven.                                            |
| buildpacks      | `/v3/buildpacks`                                                                                             | `enabled`/`locked` optional.                                                       |
| security-groups | `/v3/spaces/:guid/running_security_groups`, `.../staging_security_groups`                                    | Rule count only; never print full rules.                                           |
| quota           | `/v3/space_quotas/:guid`, `/v3/organization_quotas/:guid`, `/v3/organizations/:guid/usage_summary`           | Existing evidence helpers.                                                         |
| marketplace     | `/v3/service_offerings`, `/v3/service_plans`                                                                 | Offering detail endpoint added.                                                    |
| get             | any allow-listed GET                                                                                         | Deep-redact the JSON.                                                              |

## Findings

- Every new command can be built from GET endpoints already permitted or from
  a small, explicitly GET-only allow-list addition. Confidence: high.
- `/v3/apps/:guid/tasks` exists in the community OpenAPI examples, and
  `/v3/tasks?app_guids=` is the canonical list endpoint. Supporting both is
  safe because both are GET. Confidence: medium-high.
- Manifest responses may be YAML; a text GET path is required so the JSON
  parser does not turn a valid manifest into an error. Confidence: high.
- `readiness_health_check`, build `error`, task `result.failure_reason`,
  sidecar memory and buildpack `enabled`/`locked` are optional fields on some
  platforms. They must be optional in types and must not trigger a failure when
  absent. Confidence: high.
- Roles/endpoint permissions differ by foundation. A 403 must become a `skip`
  finding with a required role instead of aborting. Confidence: high.

## Open unknowns

- The exact role needed to read `/v3/roles` varies (SpaceAuditor, OrgManager or
  Admin). Until confirmed, the skip finding names `SpaceAuditor` and the
  research/plan records this as a residual unknown.
- `cf logs` output format varies by platform. Phase 2 keeps raw redacted lines
  and a conservative error classifier; Phase 3 replaces it with the structured
  parser.
- `cf manifest` output encoding is platform-dependent (YAML or JSON). The
  inspector returns redacted text and never parses it as JSON.
- `cf marketplace` plan visibility fields differ between CAPI versions; absent
  values are omitted.

## Conclusion

All parity commands can stay read-only with GET-only allow-list entries and
fail-soft permission handling. The only new client capability is a redacted
text GET for manifests. Fields that are not guaranteed across platforms stay
optional and produce `info`/`skip` findings rather than false failures.
