/**
 * CAP auto-discovery entrypoint.
 *
 * CAP loads `<package>/cds-plugin` for every dependency that exposes it. The
 * implementation lives in TypeScript at `src/cds-plugin.ts` and is compiled to
 * `dist/cds-plugin.js` by `npm run build`.
 */
try {
  require('./dist/cds-plugin');
} catch (error) {
  if (
    error &&
    error.code === 'MODULE_NOT_FOUND' &&
    String(error.message).includes('dist/cds-plugin')
  ) {
    error.message =
      'btp-health-check: dist/cds-plugin.js is missing. Run "npm run build" before loading the plugin.';
  }
  throw error;
}
