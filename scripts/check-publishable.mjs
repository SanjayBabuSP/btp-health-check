import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const problems = [];
const warnings = [];

if (pkg.private === true) {
  problems.push('package.json still has "private": true — remove it to publish.');
}

if (pkg.name === 'cap-js-plugin-template') {
  problems.push(
    'package.json still uses the template name — run "npm run template:init -- --name <package>" first.'
  );
}

if (JSON.stringify(pkg).includes('YOUR_ORG')) {
  problems.push('repository, bugs or homepage still contain the YOUR_ORG placeholder.');
}

if (!pkg.author) {
  warnings.push('package.json has no "author" — recommended before publishing.');
}

if (problems.length > 0) {
  console.error('Package is not publishable:');
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}

for (const warning of warnings) {
  console.warn(`Warning: ${warning}`);
}

console.log(`Package metadata is publishable: ${pkg.name}@${pkg.version}`);
