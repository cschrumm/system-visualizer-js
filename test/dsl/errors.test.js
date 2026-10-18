import { describe, it, expect } from 'vitest';
import { parse, DslError } from 'systemviz/dsl';

function fails(src, opts) {
  try {
    parse(src, opts);
  } catch (e) {
    expect(e).toBeInstanceOf(DslError);
    return e;
  }
  throw new Error('expected a DslError');
}

describe('DSL errors', () => {
  it('reports unexpected characters with line and column', () => {
    const e = fails('service a\nservice b ~');
    expect(e.line).toBe(2);
    expect(e.column).toBe(11);
    expect(e.reason).toMatch(/Unexpected character/);
  });
  it('names the group of an unterminated block', () => {
    expect(fails('group g {\n service a').reason).toMatch(/Unterminated block for "g"/);
  });
  it('reports unterminated lists and strings', () => {
    expect(fails('service a items=[x, y').reason).toMatch(/Unterminated list/);
    expect(fails('service a "x').reason).toMatch(/Unterminated string/);
  });
  it('expects a value after =', () => {
    expect(fails('service a x=').reason).toMatch(/Expected a value/);
  });
  it('explains unknown statements', () => {
    expect(fails('frobnicate').reason).toMatch(/Unknown statement "frobnicate"/);
    expect(fails('node').reason).toMatch(/Expected a node id/);
  });
  it('strict mode names the undeclared endpoint', () => {
    expect(fails('a -> b', { strict: true }).reason).toMatch(/Undeclared element "a"/);
  });
  it('duplicate ids point at the second declaration', () => {
    const e = fails('service a\n\nservice a');
    expect(e.line).toBe(3);
    expect(e.reason).toMatch(/Duplicate id "a"/);
  });
  it('rejects a missing edge kind after a colon and bad layer references', () => {
    expect(fails('service a\nservice b\na -> b :').reason).toMatch(/Expected an edge kind/);
    expect(fails('service a @').reason).toMatch(/Expected a layer id/);
  });
});
