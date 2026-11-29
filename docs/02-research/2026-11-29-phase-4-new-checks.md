# Research note — Phase 4 new BTP failure checks

- Date: 2026-11-29
- Author: opencode (agent)
- Status: confirmed with heuristics
- Related plan: `docs/03-plans/2026-11-29-phase-4-new-checks.md`

## Question

Which new checks can be added from already-confirmed GET evidence and local
project files to catch the most common BTP/CAP failures without weakening the
read-only or no-new-runtime-dependency rules?

## Evidence

- Source 1: Phase 2 collectors for builds, tasks, sidecars, process stats,
  audit events and security groups.
- Source 2: CF v3 process stats expose `cpu`, `cpu_entitlement`, `log_rate`,
  `log_rate_limit`; builds expose `state`/`error`; tasks expose
  `result.failure_reason`; sidecars expose `memory_in_mb`.
- Source 3: `src/cf/node-eol.json` carries the checked Node.js EOL table.
- Source 4: MTA/CAP projects declare `xs-security.json`, `xs-app.json`,
  `mta.yaml` and `package.json`; no YAML dependency is allowed.
- Source 5: local project files are credentials-free and safe to read in the
  CLI and the CAP health endpoint.

## Findings

- Build/task/sidecar/CPU/log-rate checks can be pure functions over the
  evidence already collected; they do not need new endpoints. Confidence: high.
- `app.recent-change` can reuse all-type audit events plus crash events and a
  30-minute window. Confidence: high.
- Space security-group and blue-green headroom are pure calculations from
  evidence already collected. Confidence: high.
- Local XS/MTA checks must be heuristic because there is no YAML parser and the
  compiled CDS model is not always available. Every message therefore says it
  is a heuristic and names the evidence it used. Confidence: medium.
- The readiness endpoint must fail closed, check the database with `SELECT 1`
  and return only `{ status }`. It is off by default. Confidence: high.

## Open unknowns

- Full CDS `@requires`/`@restrict` resolution needs a compiled CSN model. The
  CLI uses a textual `@requires` scan; the CAP plugin passes the model but this
  phase does not deep-walk annotations.
- MTA destination content is parsed with an indentation-aware scan; unusual YAML
  layouts may be missed.
- Readiness currently checks the database only; required remote bindings are
  left to CAP startup.

## Conclusion

The CF checks are safe and deterministic. The local checks are intentionally
heuristic and never change files. The readiness endpoint is opt-in and returns
no details, so it is production-safe.
