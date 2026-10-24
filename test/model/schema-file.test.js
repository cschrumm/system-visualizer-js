import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { schema, validateModel } from 'systemviz';
import { parse } from 'systemviz/dsl';

const file = new URL('../../docs/schema/systemviz.schema.json', import.meta.url);
const detailed = new URL('../../docs/detailed_dsl.md', import.meta.url);

describe('published JSON Schema', () => {
  it('docs/schema/systemviz.schema.json is up to date (run `pnpm schema`)', () => {
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(JSON.stringify(schema)));
  });
  it('describes the settings of every light and material type', () => {
    const materials = schema.properties.advanced.properties.materials.items;
    const phong = materials.allOf.find((b) => b.if.properties.type.enum.includes('MeshPhongMaterial'));
    expect(phong.then.additionalProperties).toBe(false);
    expect(phong.then.properties.shininess).toEqual({ type: 'number' });
    expect(phong.then.properties.side.enum).toContain('double');
    expect(schema.$defs.color.anyOf.length).toBe(4);
  });
});

describe('docs/detailed_dsl.md examples', () => {
  // every ```sv block in the document must parse and validate
  const blocks = [...readFileSync(detailed, 'utf8').matchAll(/```sv\n([\s\S]*?)```/g)].map((m) => m[1]);
  it('has examples', () => expect(blocks.length).toBeGreaterThanOrEqual(3));
  it.each(blocks.map((b, i) => [i + 1, b]))('example %i parses and validates', (_, src) => {
    const r = validateModel(parse(src));
    expect(r.errors).toEqual([]);
  });
});
