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
