# {{name}}

[![CI](https://github.com/{{repoPath}}/actions/workflows/ci.yml/badge.svg)](https://github.com/{{repoPath}}/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/{{encodedName}}.svg)](https://www.npmjs.com/package/{{name}})
[![license](https://img.shields.io/npm/l/{{encodedName}}.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](package.json)

> {{description}}

## Overview

`{{name}}` is an SAP CAP plugin. CAP discovers it automatically through
`cds-plugin.js`; add it as a dependency of your CAP project and it activates on
the configured lifecycle hook.

Replace this section with what your plugin actually does, which CAP services it
targets, and any operational notes.

## Installation

```bash
npm install {{name}}
```

`@sap/cds` is a peer dependency and stays under the control of the host
application.

## Configuration

Configure the plugin in `package.json` or `.cdsrc.json`:

```json
{
  "cds": {
    "requires": {
      "{{configKey}}": {
        "enabled": true
      }
    }
  }
}
```

| Field     | Type      | Default | Description    |
| --------- | --------- | ------- | -------------- |
| `enabled` | `boolean` | `true`  | Master switch. |

Precedence: `cds.requires.{{configKey}}` → `cds.{{configKey}}` → defaults. Invalid
sections and value types are ignored.

Logs use the `{{logNamespace}}` namespace.

## Programmatic API

```typescript
import { applyPlugin, getConfig, DEFAULTS } from '{{name}}';
```

CAP loads the plugin through `{{name}}/cds-plugin`; the package root exposes the
public API only.

## Development

```bash
npm install
npm run build
npm test
npm run test:coverage
npm run check:package
```

| Script                     | Description                                    |
| -------------------------- | ---------------------------------------------- |
| `npm run build`            | Compile TypeScript to `dist/`                  |
| `npm test`                 | Build and run unit + integration tests         |
| `npm run test:unit`        | Fast unit tests                                |
| `npm run test:integration` | In-process CAP server tests                    |
| `npm run lint`             | ESLint with zero warnings                      |
| `npm run format:check`     | Prettier check                                 |
| `npm run check:package`    | Build, verify exports, publint, types and size |

The test application lives in `test/app/` and is started by
`test/integration/`. Add seed data under `test/app/db/data/`.

## Releasing

Releases are automated after `"private": true` is removed:

1. Configure npm Trusted Publishing for this repository and
   `.github/workflows/release.yml` on npmjs.com.
2. Push Conventional Commits to `main`.
3. release-please opens the release PR; merging it publishes with provenance.

Non-release pushes publish `canary` versions. See `CONTRIBUTING.md` for the
commit conventions.

## Documentation

- `docs/01-canonical/AI_WIKI.md` — architecture and rationale
- `docs/05-reference/API.md` — exported API and configuration
- `docs/AGENTS.md` — required research + plan workflow

## License

MIT. See [LICENSE](LICENSE).
