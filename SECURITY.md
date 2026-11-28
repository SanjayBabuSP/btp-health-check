# Security policy

## Supported versions

The current `0.2.x` line is supported. `0.1.0` was never published.

## Security model

- The package is read-only for SAP BTP and Cloud Foundry. Every CF API call is
  a `GET` through the allow-list in `src/cf/allowlist.ts`.
- The only other CF commands are `cf version`, the `cf target` config read and
  `cf logs --recent`. `cf logs` is used only by the memory command, can be
  skipped with `--no-logs`, and is anchored and redacted.
- Recorded bundles (`cf record`) are redacted and tested for JWTs, PEM material,
  client secrets and credentials embedded in URLs.
- No telemetry, no token persistence and no `--show-secrets` default.
- `destination --app` keeps credentials in memory and never writes them into a
  snapshot or a recorded bundle.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report vulnerabilities privately through the repository's **Security → Report a
vulnerability** page (GitHub Security Advisories). Include the affected version,
a reproduction and the impact you observed.

You can expect an acknowledgement within a few business days. Please allow time
for a fix before public disclosure.
