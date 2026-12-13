# Changelog

## [1.1.0](https://github.com/SanjayBabuSP/btp-health-check/compare/v1.0.0...v1.1.0) (2026-12-13)


### Features

* **audit:** implement CAP best-practices audit with scoring and reporting ([3abda51](https://github.com/SanjayBabuSP/btp-health-check/commit/3abda51f24d1e6ae12461935d1647936039f08a3))

## [1.0.0](https://github.com/SanjayBabuSP/btp-health-check/compare/v0.3.1...v1.0.0) (2026-11-29)


### ⚠ BREAKING CHANGES

* CLI JSON output is now the schemaVersion 1 Report envelope with findings, summary, evidence and next steps instead of each tool's native report object. Text and Markdown output keep the existing layout; the typed library functions are unchanged.

### Features

* add read-only Cloud Foundry command parity ([70637a9](https://github.com/SanjayBabuSP/btp-health-check/commit/70637a9bac46c63112c88288127045b00e478592))
* add staging, capacity, local XS and readiness checks ([3048bc7](https://github.com/SanjayBabuSP/btp-health-check/commit/3048bc7c91634ed432802193b7076b61373397e4))
* add structured logs, timeline and doctor ([5ac9689](https://github.com/SanjayBabuSP/btp-health-check/commit/5ac96899a61f06c64fdfda41e3e4f838ba19471f))
* emit a versioned report envelope from every command ([81b48ef](https://github.com/SanjayBabuSP/btp-health-check/commit/81b48efc286ade3bd7843279448f5de23ad33d3b))


### Bug Fixes

* harden redaction, CF CLI allow-list and exit codes ([ec6b7f2](https://github.com/SanjayBabuSP/btp-health-check/commit/ec6b7f215f34c27d49899723f3e84f408c62fb8e))

## [0.3.1](https://github.com/SanjayBabuSP/btp-health-check/compare/v0.3.0...v0.3.1) (2026-11-28)


### Bug Fixes

* remove registry-url from publish jobs to prevent misleading 404 errors ([d202a18](https://github.com/SanjayBabuSP/btp-health-check/commit/d202a1851735c1ad938c966db1c84304fd507c00))

## [0.3.0](https://github.com/SanjayBabuSP/btp-health-check/compare/v0.2.0...v0.3.0) (2026-11-28)


### Features

* enhance release workflow with npm package existence check and bootstrap instructions ([3cdaae8](https://github.com/SanjayBabuSP/btp-health-check/commit/3cdaae8988e24e460db0d481543fb09302779ef3))

## [0.2.0](https://github.com/SanjayBabuSP/btp-health-check/compare/v0.1.0...v0.2.0) (2026-11-28)


### Features

* initial btp health-check diagnostic suite ([87c9523](https://github.com/SanjayBabuSP/btp-health-check/commit/87c95237d3d348700a516d45ae65f28acb02b7c4))

## Changelog

All notable changes to this project are documented in this file.

This file is maintained by [release-please](https://github.com/googleapis/release-please)
from [Conventional Commits](https://www.conventionalcommits.org/). Do not edit
it by hand.
