import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const localRequire = createRequire(__filename);
const root = path.join(__dirname, '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  name: string;
};

const impl = localRequire.resolve(`${pkg.name}/cds-plugin`, { paths: [root] });

process.env.CDS_PLUGINS = JSON.stringify({
  [pkg.name]: { impl },
});
