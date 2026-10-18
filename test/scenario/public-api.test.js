import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as core from 'systemviz';
import * as three from 'systemviz/three';
import * as svg from 'systemviz/svg';
import * as dsl from 'systemviz/dsl';
import * as element from 'systemviz/element';
import * as adapters from 'systemviz/adapters';

const expected = {
  core: ['createSystemViz', 'SystemViz', 'SystemGraph', 'normalizeModel', 'validateModel', 'schema', 'ModelError', 'Registry', 'createRegistry', 'runLayout', 'resolveLayoutOptions', 'layeredEngine', 'treeEngine', 'gridEngine', 'manualEngine', 'forceEngine', 'orthogonalRouter', 'straightRouter', 'polylineRouter', 'TrafficEngine', 'defaultColorizeNode', 'svgRenderer', 'renderToString', 'createSource', 'sseSource', 'websocketSource', 'pollSource', 'iterableSource', 'functionSource', 'timerSource', 'lightTheme', 'darkTheme', 'resolveTheme', 'applyPrimitiveOp', 'builtinPrimitives', 'Polyline', 'Emitter', 'version'],
  three: ['threeRenderer', 'ThreeRendererInstance', 'makeLabelSprite'],
  svg: ['svgRenderer', 'renderToString', 'describeScene', 'shapePath', 'makeProjection', 'computeViewBox', 'SvgRendererInstance'],
  dsl: ['parse', 'compile', 'stringify', 'tokenize', 'treePaths', 'DslError'],
  element: ['SystemVizElement', 'defineElement'],
  adapters: ['createSource', 'sseSource', 'websocketSource', 'pollSource', 'iterableSource', 'functionSource', 'timerSource', 'parseMessage', 'dispatch', 'builtinSources', 'installBuiltinSources'],
};

describe('public API surface', () => {
  it.each(Object.entries({ core, three, svg, dsl, element, adapters }))('%s exports the documented names', (name, mod) => {
    for (const key of expected[name]) expect(typeof mod[key], `${name}.${key}`).not.toBe('undefined');
  });
  it('version matches package.json', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../packages/systemviz/package.json', import.meta.url)), 'utf8'));
    expect(core.version).toBe(pkg.version);
  });
  it('package.json exports every sub-path with types first', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../packages/systemviz/package.json', import.meta.url)), 'utf8'));
    for (const key of ['.', './three', './svg', './dsl', './element', './element/define', './adapters']) {
      expect(Object.keys(pkg.exports[key])).toEqual(['types', 'default']);
    }
    expect(pkg.sideEffects).toEqual(['./dist/element/define.js']);
    expect(pkg.peerDependenciesMeta.three.optional).toBe(true);
  });
  it('the built dist, when present, exposes the SystemViz global and the schema', async () => {
    const dist = fileURLToPath(new URL('../../packages/systemviz/dist/', import.meta.url));
    if (!existsSync(`${dist}systemviz.iife.min.js`)) return;
    const vm = await import('node:vm');
    const ctx = { self: {}, console, performance, setTimeout, clearTimeout, URL, TextDecoder, TextEncoder, queueMicrotask, AbortController, structuredClone };
    ctx.globalThis = ctx;
    ctx.window = ctx;
    vm.runInNewContext(readFileSync(`${dist}systemviz.iife.min.js`, 'utf8'), ctx);
    expect(typeof ctx.SystemViz.createSystemViz).toBe('function');
    expect(typeof ctx.SystemViz.parse).toBe('function');
    expect(JSON.parse(readFileSync(`${dist}schema.json`, 'utf8')).$id).toBe(core.schema.$id);
  });
});
