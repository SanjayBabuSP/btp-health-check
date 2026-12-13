# Reference — CAP best-practices audit

- Date: 2026-12-13
- Author: opencode agent
- Status: verified
- Source: <https://cap.cloud.sap/docs/node.js/best-practices> (fetched
  2026-12-13), plus the package's local Node.js EOL table
  (`src/cf/node-eol.json`).

## What this source is

The SAP CAP Node.js best-practices page is the authoritative public guidance for
CAP Node.js applications. It covers dependency management, application
security, availability checks, error handling, request timestamps, Decimal/Int64
handling, custom streaming and custom `$count` handlers.

`btp-health-check audit` turns the static, locally verifiable parts of that
guidance into a Lighthouse-style score. It is intentionally narrower than the
page: it does not claim to prove runtime behaviour, and it does not replace the
existing `app` and `space` commands for a deployed application.

## Extracted facts

- High: CAP recommends caret ranges for direct dependencies and a committed
  lockfile before deployment. Exact pins and wildcards are anti-patterns.
- High: CAP recommends `helmet`, a Content Security Policy, CSRF protection and
  explicit CORS configuration. App Router protects non-GET/HEAD routes by
  default.
- High: CAP Node.js provides an anonymous `/health` endpoint from `@sap/cds^7.8`.
- High: CAP recommends letting unexpected errors crash, not swallowing them and
  not replacing the original error.
- High: `req.timestamp` gives request-consistent timestamps.
- High: `Decimal` and `Int64` values are strings; arithmetic belongs in the
  database.
- High: custom `READ` handlers should support `/$count` and `$count=true`.
- Medium: `new Date()` under `srv/` is only a hint; it is not always wrong, so
  the audit reports it as informational.
- Medium: static CSRF/CORS detection can miss dynamic middleware. Findings carry
  a confidence value and evidence.

## Measurements

| Case                         | Value | Unit       | Evidence                        |
| ---------------------------- | ----- | ---------- | ------------------------------- |
| Category weights             | 100   | points     | `src/audit/types.ts`            |
| Passing audit value          | 1     | per weight | `src/audit/score.ts`            |
| Warning audit value          | 0.5   | per weight | `src/audit/score.ts`            |
| Failing audit value          | 0     | per weight | `src/audit/score.ts`            |
| `info` / `skip` contribution | 0     | per weight | Excluded from applicable checks |
| Default `--fail-on`          | fail  | threshold  | `src/cli.ts`                    |
| Default output format        | text  | format     | `src/cli.ts`                    |

## Audit catalog

### Dependencies — weight 20

| ID                      | Weight | Statuses           | What it checks                                                     | CAP anchor      |
| ----------------------- | -----: | ------------------ | ------------------------------------------------------------------ | --------------- |
| `deps.cds-declared`     |      3 | fail               | `@sap/cds` is declared in dependencies or devDependencies.         | `#use-caret`    |
| `deps.caret`            |      2 | fail / warn / pass | Direct `@sap/*` ranges use caret; exact/tilde warn, wildcard fail. | `#use-caret`    |
| `deps.lockfile`         |      2 | warn               | `package-lock.json` or `npm-shrinkwrap.json` exists.               | `#deploy`       |
| `deps.lockfile-tracked` |      1 | warn               | The lockfile is not ignored by `.gitignore`.                       | `#deploy`       |
| `deps.cap-major`        |      2 | warn               | The declared CAP major is 9 or newer.                              | `#upgrade`      |
| `deps.duplicate-cds`    |      1 | warn               | The lockfile contains more than one `@sap/cds` version.            | `#use-caret`    |
| `deps.node-engine`      |      2 | fail / warn / pass | `engines.node` is declared and does not allow an EOL major.        | `#dependencies` |

### Security — weight 25

| ID                | Weight | Statuses           | What it checks                                                                   | CAP anchor                               |
| ----------------- | -----: | ------------------ | -------------------------------------------------------------------------------- | ---------------------------------------- |
| `security.helmet` |      2 | warn               | Helmet is installed and mounted during CAP bootstrap.                            | `#securing-your-application`             |
| `security.csp`    |      2 | fail / warn / pass | Helmet's CSP, a `contentSecurityPolicy` option or a CSP header exists.           | `#content-security-policy-csp`           |
| `security.csrf`   |      3 | fail / warn / pass | App Router routes do not disable CSRF; a custom CSRF handler may also pass.      | `#cross-site-request-forgery-csrf-token` |
| `security.cors`   |      2 | fail / pass        | No wildcard `Access-Control-Allow-Origin: *` or default `cors()` middleware.     | `#cross-origin-resource-sharing-cors`    |
| `security.auth`   |      1 | warn               | `xs-security.json`, `cds.requires.auth` or a CDS `@requires`/`@restrict` exists. | `#securing-your-application`             |

### Availability — weight 15

| ID                       | Weight | Statuses           | What it checks                                                   | CAP anchor             |
| ------------------------ | -----: | ------------------ | ---------------------------------------------------------------- | ---------------------- |
| `availability.health`    |      3 | fail / warn / pass | A custom `/health` route or `@sap/cds >= 7.8` built-in endpoint. | `#anonymous-ping`      |
| `availability.readiness` |      1 | info               | A readiness route or `SELECT 1` check is present.                | `#availability-checks` |

### Error handling — weight 15

| ID                       | Weight | Statuses | What it checks                                                               | CAP anchor                     |
| ------------------------ | -----: | -------- | ---------------------------------------------------------------------------- | ------------------------------ |
| `errors.crash-handler`   |      3 | warn     | `process.on('uncaughtException')` or `unhandledRejection` intercepts errors. | `#let-it-crash`                |
| `errors.empty-catch`     |      2 | warn     | An empty `catch {}` block.                                                   | `#let-it-crash`                |
| `errors.swallowed-catch` |      2 | warn     | A `catch` block that only logs and continues.                                | `#let-it-crash`                |
| `errors.origin`          |      2 | warn     | `throw new Error(...message)` replaces the original error.                   | `#dont-hide-origins-of-errors` |

### Data correctness — weight 15

| ID                   | Weight | Statuses           | What it checks                                                                 | CAP anchor        |
| -------------------- | -----: | ------------------ | ------------------------------------------------------------------------------ | ----------------- |
| `data.timestamps`    |      0 | info               | `new Date()` under `srv/` without `req.timestamp` usage.                       | `#timestamps`     |
| `data.decimal-int64` |      2 | warn / pass / skip | No JavaScript arithmetic or `Number()` conversion on CDS Decimal/Int64 fields. | `#decimals-int64` |
| `data.custom-count`  |      2 | warn / pass / info | Custom `READ` handlers mention `$count` or delegate with `next()`.             | `#custom-count`   |

### Project hygiene — weight 10

| ID                       | Weight | Statuses    | What it checks                                                           | CAP anchor                   |
| ------------------------ | -----: | ----------- | ------------------------------------------------------------------------ | ---------------------------- |
| `hygiene.private-config` |      3 | fail / pass | `.cdsrc-private.json`, `default-env.json` and `.env` are ignored by git. | `#securing-your-application` |
| `hygiene.tests`          |      2 | warn / pass | A test script and at least one test file exist.                          | `#best-practices`            |
| `hygiene.ci`             |      1 | warn / pass | A CI configuration exists.                                               | `#best-practices`            |
| `hygiene.mta`            |      1 | info / pass | An `mta.yaml`/`mta.yml` deployment descriptor exists.                    | `#deploy`                    |

## Scoring

```text
category score = 100 × Σ(weight × value) / Σ(weight)
value = pass: 1, warn: 0.5, fail: 0
overall score = Σ(category score × category weight) / Σ(category weight)
```

`info` and `skip` findings are excluded from the denominator. A category with no
applicable checks has `score: null` and is excluded from the overall score. The
overall status is `fail` if any finding fails, `warn` if any finding warns, and
`pass` otherwise. The score is therefore a weighted completion indicator, not a
security certification.

## CLI contract

```bash
btp-health-check audit [root] \
  [--format text|json|markdown|html|sarif|llm] \
  [--fail-on fail|warn|none] \
  [--min-score 0-100] \
  [--category dependencies,security,...] \
  [--output <file>]
```

- `--format text` is the default Lighthouse-style terminal report.
- `--format html` writes a self-contained report; use `--output cap-audit.html`.
- `--fail-on fail` exits `1` when any finding fails. `--fail-on warn` also fails
  on warnings. `--fail-on none` never fails on findings.
- `--min-score 90` exits `1` when the overall score is below 90, even if
  `--fail-on none` is set.
- `--category` limits the scan and renormalises the score across the selected
  categories.
- Invalid scores, unknown categories, missing `package.json`, invalid JSON or a
  directory that is not a CAP project exit `2`.

The JSON output is the normal v1 report envelope. The audit-specific values are
in `data`:

```json
{
  "score": 85,
  "categories": [{ "id": "dependencies", "score": 83, "weight": 20 }],
  "project": { "name": "my-app", "cdsRange": "^9.1.0", "hasLockfile": true },
  "source": "https://cap.cloud.sap/docs/node.js/best-practices"
}
```

## Applicable rules

- The audit is read-only. It must never modify project files, install packages,
  call the network or read credentials.
- A finding must include a stable ID, a status, a cause and a CAP docs link.
- Heuristic checks must carry `confidence` and evidence.
- `fail` is reserved for clear, actionable violations; uncertain checks use
  `warn` or `info`.
- The score must be deterministic for the same project, Node EOL table and date.
- A new check must be added to this catalog and covered by a unit test.

## Limitations

- Static analysis cannot see runtime middleware, dynamic CORS origins, reverse
  proxy configuration or custom CSRF implementations.
- The CAP major check uses 9 as the current major for the 2026 snapshot; older
  supported projects receive a warning, not a hard failure.
- `new Date()` is informational because it is valid outside request handlers.
- The Decimal/Int64 check only sees direct arithmetic and `Number()`/`parse*`
  calls on fields declared in local `.cds` files.
- The custom `$count` check is a text heuristic around `.on('READ'` handlers; it
  cannot prove every code path.
- The private-config check reads `.gitignore`; it does not inspect the git index
  for files that were committed before the ignore rule was added. It skips the
  contents of `.cdsrc-private.json`, `default-env.json` and `.env` entirely.
- The audit does not run `npm audit`, inspect the registry or validate SBOMs.
  That would require network access and a separate vulnerability source.
- The audit does not assess a deployed app; use `btp-health-check app` or
  `space` for runtime evidence.

## Related documents

- `docs/01-canonical/AI_WIKI.md`
- `docs/02-research/2026-12-13-cap-best-practices-audit.md`
- `docs/03-plans/2026-12-13-cap-best-practices-audit.md`
- `README.md`
- `docs/05-reference/API.md`
