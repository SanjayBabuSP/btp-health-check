# Research note — Phase 3 structured logs, timeline and doctor

- Date: 2026-11-29
- Author: opencode (agent)
- Status: confirmed with open unknowns
- Related plan: `docs/03-plans/2026-11-29-phase-3-debugging-aids.md`

## Question

How can `cf logs --recent` be turned into structured, classified evidence and
merged with audit events, builds, droplets, tasks and process uptimes into a
single timeline that `doctor` can rank into root-cause candidates?

## Evidence

- Source 1: Phase 2 `src/cf/inspect/events.ts` already parses
  `timestamp [SOURCE/instance] message` lines and classifies a small set of
  errors. The format matches Cloud Foundry loggregator output.
- Source 2: Gorouter access-log lines use
  `[RTR/<index>] METHOD host path status response_time ...` and may append
  `x_cf_routererror=<value>`. Fields are positional and optional.
- Source 3: the existing crash classifier in `src/memory/crash.ts` uses
  anchored regexes for exit 137 and the V8 fatal line. The Phase 3 rule table
  reuses those patterns instead of duplicating them.
- Source 4: CF v3 audit events expose `type`, `created_at`, `data` and `actor`;
  builds/droplets/tasks expose `created_at` and state/error fields.
- Source 5: process stats expose `uptime`, so process start time is
  `now - uptime`.

## Findings

- A structured line is `timestamp + [source] + message`; the source is split
  into family (`APP/PROC/WEB`, `RTR`, `STG`, `API`, `CELL`, `SSH`, `LGR`,
  `APP/TASK/<name>`) and instance index. Unparseable lines stay as `UNKNOWN`
  and are never dropped. Confidence: high.
- RTR parsing should be defensive: method/path/status are usually present,
  response time and `x_cf_routererror` are optional. Percentiles are computed
  from the parsed response times; the query string is stripped from paths used
  in findings. Confidence: high.
- The rule table should be declarative (id, anchored pattern, cause, fix, docs,
  next) so new community patterns do not require new code paths. Confidence:
  high.
- Timeline entries need a stable sort key (`at`, then source, then kind) so
  golden tests are deterministic. Confidence: high.
- A "change before failure" is any update/env/restart/restage/deployment or
  binding event in the 30-minute window before a crash. The correlation bonus
  should influence doctor ranking but not create a false root cause by itself.
  Confidence: medium-high.

## Open unknowns

- Gorouter line layouts differ between foundation versions; response time may
  be the 4th or a later numeric field. The parser records the first plausible
  response time and leaves it optional.
- The exact `x_cf_routererror` values vary; the analyzer reports the observed
  values instead of hard-coding only `no_endpoints`.
- `doctor` destination inspection is best-effort and read-only. If binding
  details are not readable, it records a `skip` finding rather than failing.
- HANA SQL error text differs by driver; the classifier matches the documented
  error codes and the common phrases.

## Conclusion

The Phase 2 log parser is the right base but needs a dedicated module, a
declarative classifier and RTR-specific analysis. Timeline and doctor can be
built from the existing inspector/evidence collectors without new endpoints or
credentials. All parsing stays redacted and offline-replayable.
