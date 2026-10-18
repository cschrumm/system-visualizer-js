import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    // Resolve the public entry points to the source so tests (including the
    // adapter packages' tests) run without a prior build. Order matters.
    alias: [
      { find: /^systemviz\/element\/define$/, replacement: r('packages/systemviz/src/element/define.js') },
      { find: /^systemviz\/(three|svg|dsl|element|adapters)$/, replacement: r('packages/systemviz/src/$1/index.js') },
      { find: /^systemviz$/, replacement: r('packages/systemviz/src/index.js') },
      { find: /^@systemviz\/(layout-dagre|layout-elk|adapter-otel)$/, replacement: r('packages/$1/src/index.js') },
    ],
  },
  test: {
    include: ['packages/*/test/**/*.test.js', 'test/**/*.test.js'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.js'],
    },
  },
});
