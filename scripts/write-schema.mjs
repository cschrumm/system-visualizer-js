// Writes docs/schema/systemviz.schema.json from the schema in packages/systemviz/src/model/schema.js.
// The same schema ships in the npm package as `systemviz/schema.json` (dist/schema.json).
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { schema } from '../packages/systemviz/src/model/schema.js';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../docs/schema/systemviz.schema.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(schema, null, 2)}\n`);
console.log(`wrote ${out}`);
