# Research note — Lighthouse-style CAP best-practices audit

- Date: 2026-12-13
- Author: opencode agent
- Status: confirmed
- Related plan: `docs/03-plans/2026-12-13-cap-best-practices-audit.md`

## Question

Can `btp-health-check` add a Lighthouse-style command that evaluates a local CAP
Node.js project against the SAP CAP best-practices guidance, returns a weighted
score, and explains what to fix without requiring Cloud Foundry credentials or
network access?

The command should feel like `lighthouse <url>`: one command, a score, category
breakdowns, actionable findings, documentation links, and machine-readable output
for CI. It must fit the existing package contracts: read-only, typed, redacted,
versioned report envelope, no `@sap/cds` import from the CLI/library, and the
same `text|json|markdown|sarif|llm` output model.

## Evidence

- SAP CAP Node.js best practices, fetched 2026-12-13:
  <https://cap.cloud.sap/docs/node.js/best-practices>
  - **Managing dependencies**: use the latest minor with caret ranges
    (`^9.1.0`), keep open ranges when publishing reuse packages, lock
    dependencies before deploying, minimise open-source dependencies, upgrade to
    the latest major promptly.
  - **Securing the application**: mount Express security middleware such as
    `helmet`, configure a Content Security Policy, protect write requests with
    CSRF handling (App Router does this by default; manual handlers are
    possible), and configure CORS explicitly rather than allowing all origins.
  - **Availability checks**: expose an anonymous ping. CAP Node.js provides
    `/health` from `@sap/cds^7.8`; more sophisticated checks should require
    authentication.
  - **Error handling**: distinguish programming and operational errors, let
    unexpected errors crash, do not hide the origin of errors, and do not catch
    errors that cannot be handled.
  - **Timestamps**: use `req.timestamp` for request-consistent managed
    timestamps.
  - **Decimals and Int64**: values are returned as strings; do arithmetic in
    the database, not in JavaScript.
  - **Custom `$count`**: custom `READ` handlers should support `/$count` and
    `$count=true`.
  - **Custom streaming (beta)**: return content information via `req.reply` or
    stream properties.
- Repository architecture, read 2026-12-13:
  - `src/cli.ts` is the Commander CLI and already separates exit codes `0`, `1`
    and `2`.
  - `src/report/types.ts` and `schema/report.v1.json` define the stable v1
    envelope. `data` is intentionally open, so a score and category breakdown
    can be added without a schema version bump.
  - `src/report/adapters.ts` maps native reports into the envelope; `audit` needs
    its own adapter.
  - `src/local/xs.ts` already proves the local, credential-free project-scan
    pattern: read files, return stable finding IDs, and explain fixes.
  - `src/cf/node-eol.ts` provides the bundled Node.js EOL table.
  - `src/cli.ts` imports `@sap/cds` nowhere; the audit must remain a pure static
    scanner.
  - `README.md` and `docs/05-reference/API.md` are the public contract.
- Existing package conventions:
  - Exit `1` means findings reached the configured threshold; exit `2` means
    usage/environment error.
  - JSON output is the v1 envelope; `--format llm` is capped at 6000 characters;
    `--format html` already exists for drift and can be reused for audit.
  - Findings have stable IDs, status, cause, fix, docs, evidence, next steps and
    optional file/line locations.
  - Unit coverage thresholds are 80% statements/lines/functions and 65% branches.
- Lighthouse model, observed behaviour:
  - A single command produces a 0–100 score, category scores, a list of
    opportunities, and an HTML report.
  - The score is a weighted average of audits; not every audit is applicable.
  - The tool is useful locally and in CI, with an explicit failure threshold.

## Findings

- **High:** the CAP best-practices page maps cleanly to six audit categories:
  dependencies, security, availability, error handling, data correctness and
  project hygiene. The first five come directly from the page; project hygiene
  covers deployment/test configuration that the page assumes but does not
  enumerate.
- **High:** a static scan can evaluate the most important rules without network
  access: dependency ranges, lockfile presence, Node engine support, helmet/CSP
  presence, CSRF/CORS configuration, health endpoint, error-handling
  anti-patterns, Decimal/Int64 arithmetic, custom `$count` support, and
  accidental private-config commits.
- **High:** the existing v1 envelope can carry the audit result in `data`
  (`score`, `categories`, `project`) and map each audit finding to the existing
  finding shape. No schema change is required.
- **High:** a weighted score with `pass=1`, `warn=0.5`, `fail=0` and
  `info/skip` excluded matches Lighthouse's "applicable audits" behaviour and
  keeps the result deterministic.
- **Medium:** some rules are necessarily heuristic:
  - static detection of CSRF and CORS can miss dynamic configuration;
  - `new Date()` is not always wrong, so it should be informational;
  - Decimal/Int64 arithmetic can be hidden behind helpers;
  - a custom `READ` handler may delegate to `next()` in a way the scanner cannot
    fully resolve.
    These rules must carry `confidence: medium|low` and a clear evidence trail.
- **Medium:** the CAP docs example uses `@sap/cds^9.1.0`; treating major 9 as
  the current major is correct for this repository's 2026 snapshot, but the
  check should be a warning, not a hard failure, so older supported projects can
  still audit.
- **High:** no network calls should be made by default. `npm audit` would add
  latency, registry/network dependency and a different vulnerability database;
  it is out of scope for the first version.

## Measurements

| Case                     | Observed                                                 | Expected                                     | Delta |
| ------------------------ | -------------------------------------------------------- | -------------------------------------------- | ----- |
| CAP docs fetch           | Page reachable, all eight best-practice sections present | Stable source for check anchors              | —     |
| Existing report envelope | `data` is unconstrained in `schema/report.v1.json`       | Audit score can be added without a v2 schema | none  |
| Existing CLI formats     | text, json, markdown, sarif, llm; drift adds html        | Audit can reuse the same renderer contract   | none  |
| Existing local scan      | Reads package/XS/MTA files without credentials           | Same pattern fits a CAP audit                | none  |

## Open unknowns

- How often the CSRF heuristic will produce false positives in projects that
  rely on App Router defaults or a custom reverse proxy. The first version will
  treat an App Router route without `csrfProtection: false` as protected.
- Whether teams want `npm audit`/SBOM data merged into the score. That needs a
  separate decision because it introduces network access and a second source of
  truth.
- Whether the score should be part of the top-level envelope. It stays in
  `data.score` for v1 compatibility; a future schema v2 can promote it.
- How to grade projects that intentionally use a non-caret range for a
  non-`@sap` dependency. The first version only checks direct `@sap/*` packages
  and `@sap/cds`.

## Conclusion

Implement a new read-only `audit` command in the existing package. It scans a
CAP project root, evaluates deterministic checks across six weighted categories,
returns a 0–100 score with category breakdowns, and emits the existing report
formats plus a self-contained HTML report. Keep network access out of the first
version, mark heuristic findings with confidence, and document every check and
its CAP docs anchor in `docs/05-reference/AUDIT.md`.
