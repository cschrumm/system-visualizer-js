// License gate: fails when a production dependency of a publishable package
// carries a license outside the allowlist (ASF category A), or when a
// category B dependency (EPL, MPL, ...) is anything but an optional peer.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const CATEGORY_A = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'Unlicense', 'CC0-1.0', 'BlueOak-1.0.0', 'Python-2.0', 'MIT-0', 'Zlib']);
const CATEGORY_B = new Set(['EPL-1.0', 'EPL-2.0', 'MPL-2.0', 'MPL-1.1', 'CDDL-1.0', 'CDDL-1.1', 'OFL-1.1', 'CPL-1.0', 'EPL-2.0 OR GPL-3.0-or-later']);

const root = new URL('..', import.meta.url).pathname;
let failures = 0;

function licenseOf(pkgJson) {
  const l = pkgJson.license ?? pkgJson.licenses?.[0]?.type;
  return typeof l === 'string' ? l : l?.type ?? 'UNKNOWN';
}

function check(pkgDir) {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  if (pkg.private) return;
  const deps = Object.keys(pkg.dependencies ?? {});
  const peers = pkg.peerDependencies ?? {};
  const optionalPeers = new Set(Object.entries(pkg.peerDependenciesMeta ?? {}).filter(([, m]) => m?.optional).map(([n]) => n));
  const entries = [...deps.map((d) => [d, 'dependency']), ...Object.keys(peers).map((d) => [d, optionalPeers.has(d) ? 'optional-peer' : 'peer'])];
  for (const [name, role] of entries) {
    let json;
    try {
      const out = execFileSync('pnpm', ['view', name, 'license', '--json'], { cwd: pkgDir, encoding: 'utf8' });
      json = JSON.parse(out);
    } catch {
      const local = join(pkgDir, 'node_modules', name, 'package.json');
      json = existsSync(local) ? licenseOf(JSON.parse(readFileSync(local, 'utf8'))) : 'UNKNOWN';
    }
    const license = typeof json === 'string' ? json : licenseOf(json ?? {});
    const normalized = license.replace(/[()]/g, '');
    const ok = [...normalized.split(/\s+OR\s+/)].some((l) => CATEGORY_A.has(l.trim()));
    const b = CATEGORY_B.has(normalized) || [...normalized.split(/\s+OR\s+/)].some((l) => CATEGORY_B.has(l.trim()));
    let verdict = 'ok';
    if (!ok && b && role !== 'optional-peer') {
      verdict = 'FAIL (category B must be an optional peer)';
      failures++;
    } else if (!ok && !b) {
      verdict = 'FAIL (not allowlisted)';
      failures++;
    } else if (!ok && b) verdict = 'ok (category B, optional peer, not bundled)';
    console.log(`${pkg.name}: ${name} [${role}] ${license} -> ${verdict}`);
  }
}

for (const name of readdirSync(join(root, 'packages'))) check(join(root, 'packages', name));
if (failures) {
  console.error(`\n${failures} license problem(s) found`);
  process.exit(1);
}
console.log('\nlicense check passed');
