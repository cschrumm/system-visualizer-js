// SPDX-License-Identifier: Apache-2.0

export class DslError extends Error {
  line: number;
  column: number;
  /** The message without the position suffix. */
  reason: string;

  constructor(message: string, line: number, column: number) {
    super(`${message} (line ${line}, column ${column})`);
    this.name = 'DslError';
    this.line = line;
    this.column = column;
    this.reason = message;
  }
}

export type Token = {
  type: 'id' | 'string' | 'number' | 'color' | 'arrow' | 'punct' | 'newline' | 'eof';
  value: string;
  line: number;
  column: number;
};

/**
 * Tokenize DSL source.
 */
export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const push = (type: Token['type'], value: string, l: number = line, c: number = col) => out.push({ type, value, line: l, column: c });
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n') {
      push('newline', '\n');
      i++;
      line++;
      col = 1;
      continue;
    }
    if (ch === '\r' || ch === ' ' || ch === '\t') {
      i++;
      col++;
      continue;
    }
    if (ch === '#' && (i + 1 >= src.length || /[\s#!]/.test(src[i + 1]))) {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      for (let k = i; k < stop; k++) {
        if (src[k] === '\n') {
          line++;
          col = 1;
        } else col++;
      }
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== q) {
        if (src[j] === '\\' && j + 1 < src.length) {
          const n = src[j + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          j += 2;
          continue;
        }
        if (src[j] === '\n') throw new DslError('Unterminated string', line, col);
        s += src[j++];
      }
      if (j >= src.length) throw new DslError('Unterminated string', line, col);
      push('string', s);
      col += j + 1 - i;
      i = j + 1;
      continue;
    }
    if (ch === '#') {
      const m = /^#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![A-Za-z0-9_-])/.exec(src.slice(i));
      if (m) {
        push('color', m[0]);
        i += m[0].length;
        col += m[0].length;
        continue;
      }
      push('punct', '#');
      i++;
      col++;
      continue;
    }
    if (ch === '-' && src[i + 1] === '>') {
      push('arrow', '->');
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '<' && src[i + 1] === '-' && src[i + 2] === '>') {
      push('arrow', '<->');
      i += 3;
      col += 3;
      continue;
    }
    if (ch === '<' && src[i + 1] === '-') {
      push('arrow', '<-');
      i += 2;
      col += 2;
      continue;
    }
    if ('{}:=@,[];()'.includes(ch)) {
      push('punct', ch);
      i++;
      col++;
      continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(src.slice(i));
    if (num && !/[A-Za-z_]/.test(src[i + num[0].length] ?? '')) {
      push('number', num[0]);
      i += num[0].length;
      col += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_$][A-Za-z0-9_$.\-/]*/.exec(src.slice(i));
    if (id) {
      push('id', id[0]);
      i += id[0].length;
      col += id[0].length;
      continue;
    }
    throw new DslError(`Unexpected character "${ch}"`, line, col);
  }
  push('eof', '');
  return out;
}
