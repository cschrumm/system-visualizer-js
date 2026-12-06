import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    // Resolve the public entry points to the source so tests (including the
    // adapter packages' tests) run without a prior build. Order matters.
    alias: [
      { find: /^systemviz\/element\/define$/, replacement: r('packages/systemviz/src/element/define.ts') },
      { find: /^systemviz\/(three|svg|dsl|element|adapters)$/, replacement: r('packages/systemviz/src/$1/index.ts') },
      { find: /^systemviz$/, replacement: r('packages/systemviz/src/index.ts') },
      { find: /^@systemviz\/(layout-dagre|layout-elk|adapter-otel)$/, replacement: r('packages/$1/src/index.ts') },
      // One copy of three.js: the root install (the version CI pins). Without this the
      // library sources resolve the peer copy under packages/systemviz/node_modules, so
      // tests compare objects from two different three builds and never test the pin.
      { find: /^three$/, replacement: r('node_modules/three/build/three.module.js') },
      { find: /^three\/addons\/(.*)$/, replacement: r('node_modules/three/examples/jsm/$1') },
    ],
  },
  test: {
    include: ['test/**/*.test.js'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
    },
  },
});
