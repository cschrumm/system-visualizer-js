// SPDX-License-Identifier: Apache-2.0
import { validateModel } from '../model/schema.js';
import { parse } from './parser.js';
import { DslError } from './tokenize.js';

import type { ParseOptions } from './parser.js';

export type DslIssue = { path: string; message: string; line?: number; column?: number };

/**
 * Validate DSL text, JSON text or a model object without loading it. DSL syntax
 * errors come back as one issue with `line` and `column`; the parsed model is
 * then checked with `validateModel()` (references, light and material
 * properties, ...), whose issues carry a `path` such as `nodes[2].capacity`.
 * Text starting with `{` is read as a JSON model. With `strict: true` typos and
 * dangling references are reported too (see `ParseOptions.strict`).
 */
export function validate(
  input: string | Record<string, any>,
  options: ParseOptions = {},
): { valid: boolean; errors: DslIssue[]; model: any; format: 'dsl' | 'json' | 'object' } {
  let format: 'dsl' | 'json' | 'object' = 'object';
  let model: any = input;
  if (typeof input === 'string') {
    if (/^\s*\{/.test(input)) {
      format = 'json';
      try {
        model = JSON.parse(input);
      } catch (e) {
        const message = (e as Error).message;
        const pos = Number(/position (\d+)/.exec(message)?.[1]);
        const at = Number.isFinite(pos) ? lineColumn(input, pos) : {};
        return { valid: false, errors: [{ path: '', message: `invalid JSON: ${message}`, ...at }], model: null, format };
      }
    } else {
      format = 'dsl';
      try {
        model = parse(input, options);
      } catch (e) {
        if (!(e instanceof DslError)) throw e;
        return { valid: false, errors: [{ path: '', message: e.reason, line: e.line, column: e.column }], model: null, format };
      }
    }
  }
  const { valid, errors } = validateModel(model, { strict: options.strict, registry: options.registry });
  return { valid, errors, model, format };
}

function lineColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, column: before[before.length - 1].length + 1 };
}
