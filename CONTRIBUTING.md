# Contributing

Thanks for contributing to this SAP CAP plugin.

## Setup

```bash
npm install
npm run build
npm test
```

Requires Node.js 20 or newer.

## Development workflow

1. Create a branch: `git checkout -b feat/my-feature`.
2. For any non-trivial change, write `docs/02-research/YYYY-MM-DD-slug.md` and
   `docs/03-plans/YYYY-MM-DD-slug.md` **before** editing source code.
3. Implement in `src/` and add or update tests.
4. Update `docs/01-canonical/AI_WIKI.md` in the same change.
5. Run the full gate:

   ```bash
   npm run format:check
   npm run lint
   npm run test:unit
   npm run test:integration
   npm run check:package
   ```

6. Commit with [Conventional Commits](https://www.conventionalcommits.org/):

   - `feat: add ...` (minor)
   - `fix: correct ...` (patch)
   - `docs: ...`, `test: ...`, `chore: ...`
   - `feat!: ...` or a `BREAKING CHANGE:` footer (major)

7. Open a pull request. CI runs formatting, lint, coverage, packaging and the
   Node 20/22/24 matrix on Ubuntu and Windows.

## Code style

- TypeScript, strict mode, no `any` in `src/`.
- CAP types come from `@cap-js/cds-types`.
- Use `cds.log(LOG_NAMESPACE)`; never `console` in `src/`.
- No explanatory inline comments. Use TSDoc for exported API and
  `TODO(template):` markers for scaffolding. Rationale belongs in the wiki.
- Validate configuration instead of trusting user input.

## Tests

- Unit tests: `test/unit/`.
- Integration tests: `test/integration/` against `test/app/`.
- Every bug fix should add a regression test that fails without the fix.
- Keep unit coverage above the thresholds in `jest.config.js`.

## Releases

Releases are automated by release-please from Conventional Commits. Do not
edit `package.json` versions or `CHANGELOG.md` by hand. Publishing uses npm
Trusted Publishing (OIDC) and runs only when `package.json` is not private.
