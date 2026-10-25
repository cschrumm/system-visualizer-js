// SPDX-License-Identifier: Apache-2.0
import { validateModel } from '../model/schema.js';
import { parse } from './parser.js';
import { DslError } from './tokenize.js';

/** @typedef {import('./parser.js').ParseOptions} ParseOptions */

/**
 * @typedef {{ path: string, message: string, line?: number, column?: number }} DslIssue
 */

/**
 * Validate DSL text, JSON text or a model object without loading it. DSL syntax
 * errors come back as one issue with `line` and `column`; the parsed model is
 * then checked with `validateModel()` (references, light and material
 * properties, ...), whose issues carry a `path` such as `nodes[2].capacity`.
 * Text starting with `{` is read as a JSON model.
 * @param {string | Record<string, any>} input
 * @param {ParseOptions} [options]
 * @returns {{ valid: boolean, errors: DslIssue[], model: any, format: 'dsl' | 'json' | 'object' }}
 */
export function validate(input, options = {}) {
  /** @type {'dsl' | 'json' | 'object'} */
  let format = 'object';
  let model = input;
  if (typeof input === 'string') {
    if (/^\s*\{/.test(input)) {
      format = 'json';
      try {
        model = JSON.parse(input);
      } catch (e) {
        const message = /** @type {Error} */ (e).message;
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
  const { valid, errors } = validateModel(model);
  return { valid, errors, model, format };
}

/** @param {string} text @param {number} offset */
function lineColumn(text, offset) {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, column: before[before.length - 1].length + 1 };
}
