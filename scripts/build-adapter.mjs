// Shared build for the small adapter packages: unbundled ESM + .d.ts + LICENSE copy.
import { build } from 'tsdown';
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const pkgDir = process.cwd();
const rootDir = resolve(pkgDir, '../..');
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
rmSync(join(pkgDir, 'dist'), { recursive: true, force: true });
await build({
  cwd: pkgDir,
  entry: ['src/index.ts'],
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  unbundle: true,
  root: join(pkgDir, 'src'),
  outDir: 'dist',
  sourcemap: true,
  fixedExtension: false,
  hash: false,
  dts: false,
  minify: false,
  report: false,
  logLevel: 'error',
  deps: { neverBundle: [/^systemviz/, /^elkjs/, /^@dagrejs/, 'three', /^three\//], onlyBundle: false },
  banner: { js: `/*! ${pkg.name} v${pkg.version} | Apache-2.0 */` },
});
execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsc', '-p', 'tsconfig.json'], { cwd: pkgDir, stdio: 'inherit' });
cpSync(join(rootDir, 'LICENSE'), join(pkgDir, 'LICENSE'));
console.log(`${pkg.name}: build ok`);
