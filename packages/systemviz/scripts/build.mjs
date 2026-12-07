// Build script: unbundled ESM for bundlers, browser ESM bundle, IIFE bundle,
// .d.ts via tsc, schema.json, LICENSE/NOTICE and THIRD_PARTY_LICENSES.
import { build } from 'tsdown';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = resolve(here, '..');
const rootDir = resolve(pkgDir, '../..');
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const require = createRequire(import.meta.url);

const banner = `/*! ${pkg.name} v${pkg.version} | Apache-2.0 | https://github.com/cschrumm/system-visualizer-js */`;

/** Locate a dependency's package directory even when its exports map hides package.json. */
function packageDir(name) {
  let dir = dirname(require.resolve(name));
  for (let i = 0; i < 6; i++) {
    const pj = join(dir, 'package.json');
    if (existsSync(pj) && JSON.parse(readFileSync(pj, 'utf8')).name === name) return dir;
    dir = dirname(dir);
  }
  throw new Error(`cannot locate package ${name}`);
}
const threeDir = packageDir('three');
const threeLicense = readFileSync(join(threeDir, 'LICENSE'), 'utf8');
const threeVersion = JSON.parse(readFileSync(join(threeDir, 'package.json'), 'utf8')).version;
const iifeBanner = `${banner}\n/*!\n * This standalone bundle includes three.js v${threeVersion} (MIT).\n * See THIRD_PARTY_LICENSES in this package for the full notice.\n */`;

function listSources(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listSources(p, base));
    else if (name.endsWith('.ts')) out.push(p);
  }
  return out;
}

rmSync(join(pkgDir, 'dist'), { recursive: true, force: true });
mkdirSync(join(pkgDir, 'dist'), { recursive: true });

const common = {
  cwd: pkgDir,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  clean: false,
  fixedExtension: false,
  hash: false,
  dts: false,
  report: false,
  logLevel: 'error',
  deps: { neverBundle: ['three', /^three\//], onlyBundle: false },
  nodeProtocol: false,
};

// 1. unbundled ES modules mirroring src/ (best tree-shaking)
await build({
  ...common,
  entry: listSources(join(pkgDir, 'src')).filter((f) => !f.endsWith('bundle.ts')),
  unbundle: true,
  root: join(pkgDir, 'src'),
  outDir: 'dist',
  sourcemap: true,
  treeshake: false,
  minify: false,
  banner: { js: banner },
});

// 2. browser ESM bundle (three stays a bare import for import maps)
for (const minify of [false, true]) {
  await build({
    ...common,
    entry: { 'systemviz.browser': 'src/bundle.ts' },
    outDir: 'dist',
    sourcemap: true,
    minify,
    outExtensions: () => ({ js: minify ? '.min.js' : '.js' }),
    banner: { js: banner },
  });
}

// 3. standalone IIFE with three bundled in, exposing the SystemViz global
for (const minify of [false, true]) {
  await build({
    ...common,
    entry: { systemviz: 'src/bundle.ts' },
    format: 'iife',
    globalName: 'SystemViz',
    deps: { neverBundle: [], alwaysBundle: ['three', /^three\//], onlyBundle: false },
    outDir: 'dist',
    // No maps for the standalone bundle: with three.js inlined they are ~8 MB, and
    // the ESM builds (which do have maps) are the ones to debug with.
    sourcemap: false,
    minify,
    outExtensions: () => ({ js: minify ? '.min.js' : '.js' }), // tsdown adds the .iife infix
    banner: { js: iifeBanner },
  });
}

// 4. type declarations
execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsc', '-p', 'tsconfig.json'], { cwd: pkgDir, stdio: 'inherit' });
// bundle entry types
writeFileSync(join(pkgDir, 'dist', 'systemviz.browser.d.ts'), "export * from './bundle.js';\n");

// 5. schema.json, licenses
const { schema } = await import(join(pkgDir, 'dist', 'model', 'schema.js'));
writeFileSync(join(pkgDir, 'dist', 'schema.json'), `${JSON.stringify(schema, null, 2)}\n`);
cpSync(join(rootDir, 'LICENSE'), join(pkgDir, 'LICENSE'));
cpSync(join(rootDir, 'NOTICE'), join(pkgDir, 'NOTICE'));
writeFileSync(
  join(pkgDir, 'THIRD_PARTY_LICENSES'),
  `THIRD-PARTY SOFTWARE NOTICES\n\nThe following third-party software is bundled ONLY in the standalone browser\nbundle (dist/systemviz.iife.js and dist/systemviz.iife.min.js). The ES module\nbuilds (dist/index.js, dist/systemviz.browser.js, ...) do not bundle any\nthird-party code; three.js is a peer dependency there.\n\n----------------------------------------------------------------------\nthree.js v${threeVersion}\nhttps://github.com/mrdoob/three.js\nLicense: MIT\n----------------------------------------------------------------------\n\n${threeLicense}\n`,
);
if (!existsSync(join(pkgDir, 'dist', 'index.js'))) throw new Error('build failed: dist/index.js missing');
console.log('build ok');
