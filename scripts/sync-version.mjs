// SPDX-License-Identifier: Apache-2.0
// Copies the systemviz package version into the `version` export of its source,
// so the published code reports the version it was released as.
// Runs after `changeset version` (see the root `version-packages` script).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '../packages/systemviz');
const { version } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const file = join(pkgDir, 'src/index.ts');
const source = readFileSync(file, 'utf8');
const pattern = /^export const version = '[^']*';$/m;
if (!pattern.test(source)) throw new Error(`no \`export const version = '…';\` line in ${file}`);
const updated = source.replace(pattern, `export const version = '${version}';`);
if (updated !== source) writeFileSync(file, updated);
console.log(`systemviz version export: ${version}`);
