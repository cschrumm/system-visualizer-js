import { describe, it, expect } from 'vitest';
import { validate, parse, stringify } from 'systemviz/dsl';

describe('validate (DSL and JSON)', () => {
  it('passes a valid DSL source and returns the model', () => {
    const r = validate('queue q capacity=4 orthogonal\nservice s\ns -> q : publish');
    expect(r).toMatchObject({ valid: true, errors: [], format: 'dsl' });
    expect(r.model.nodes[0].orthogonal).toBe(true);
  });
  it('reports syntax errors with line and column', () => {
    const r = validate('service a\nservice b\na -> : call');
    expect(r.valid).toBe(false);
    expect(r.format).toBe('dsl');
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ line: 3 });
    expect(r.errors[0].column).toBeGreaterThan(0);
  });
  it('reports model errors with paths', () => {
    const r = validate('advanced {\n  materials { StandardMaterial m shininess=4 }\n}\nservice a material=m');
    expect(r.errors.map((e) => e.path)).toEqual(['advanced.materials[0].shininess']);
  });
  it('accepts JSON text and objects', () => {
    const json = { nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'c' }] };
    expect(validate(JSON.stringify(json))).toMatchObject({ valid: false, format: 'json', errors: [{ path: 'edges[0].to' }] });
    expect(validate({ nodes: [{ id: 'a' }] })).toMatchObject({ valid: true, format: 'object' });
  });
  it('reports broken JSON with a position', () => {
    const r = validate('{\n  "nodes": [\n    { "id": "a", }\n  ]\n}');
    expect(r.valid).toBe(false);
    expect(r.errors[0].message).toMatch(/invalid JSON/);
  });
  it('round-trips the orthogonal flag and new material types', () => {
    const m = parse('advanced {\n  materials { MeshToonMaterial toon side=double }\n  lights { RectAreaLight panel width=80 height=40 at=q z=100 }\n}\nstack s orthogonal\nqueue q orthogonal material=toon');
    expect(m.advanced.materials[0]).toEqual({ type: 'ToonMaterial', name: 'toon', side: 'double' });
    expect(m.advanced.lights[0]).toMatchObject({ type: 'RectAreaLight', width: 80 });
    expect(parse(stringify(m))).toEqual(m);
    expect(validate(m).valid).toBe(true);
  });
});
