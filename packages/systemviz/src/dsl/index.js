// SPDX-License-Identifier: Apache-2.0
import { camelCase } from '../util/ids.js';
import { canonicalType, LIGHT_TYPES, MATERIAL_TYPES, DEFAULT_LIGHTS } from '../model/advanced.js';
import { validateModel } from '../model/schema.js';

/**
 * systemviz DSL: a small, line-oriented language that compiles to the JSON model.
 *
 * ```
 * layer edge z=0
 * layer services z=1
 * service api "Orders API" @services
 * queue orders capacity=500 @services
 * service worker long-running @services
 * database db @data
 * group checkout "Checkout" layout=layered dir=right routing=orthogonal padding=16 {
 *   api -> orders : publish
 *   orders -> worker : consume
 * }
 * worker -> db : call "writes"
 * style publish color=#f59e0b dashed
 * layout engine=layered dir=down nodeGap=40
 * view picking
 * advanced {
 *   lights { sun intensity=2; PointLight lamp at=api z=120 }
 *   materials { PhongMaterial matte shininess=10; PhysicalMaterial glass transmission=0.8 }
 *   shadow map-size=2048
 * }
 * ```
 *
 * Statements: `layer`, `group` / `box` (nestable blocks), `style`, `layout`, `view`, `advanced`,
 * node declarations (`<kind> <id> ["label"] [attrs] [@layer]`), edge chains
 * (`a -> b -> c : kind ["label"] [attrs]`, also `<-` and `<->`) and any
 * keyword registered through `registry.registerDslKeyword()`.
 */

export class DslError extends Error {
  /**
   * @param {string} message
   * @param {number} line
   * @param {number} column
   */
  constructor(message, line, column) {
    super(`${message} (line ${line}, column ${column})`);
    this.name = 'DslError';
    this.line = line;
    this.column = column;
    this.reason = message;
  }
}

/**
 * @typedef {{ type: 'id' | 'string' | 'number' | 'color' | 'arrow' | 'punct' | 'newline' | 'eof', value: string, line: number, column: number }} Token
 */

/**
 * Tokenize DSL source.
 * @param {string} src
 * @returns {Token[]}
 */
export function tokenize(src) {
  /** @type {Token[]} */
  const out = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const push = (type, value, l = line, c = col) => out.push({ type, value, line: l, column: c });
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

/**
 * @typedef {object} ParseOptions
 * @property {import('../registry.js').Registry} [registry]  provides custom keywords and kinds
 * @property {boolean} [strict]  error on undeclared edge endpoints (default: auto-declare)
 * @property {string} [defaultKind]
 */

/**
 * Parse DSL text into a (loose) model. Pass the result to `viz.load()` or `normalizeModel()`.
 * @param {string} source
 * @param {ParseOptions} [options]
 */
export function parse(source, options = {}) {
  const tokens = tokenize(source);
  const p = new Parser(tokens, options);
  return p.parseProgram();
}

/** Alias of {@link parse}. */
export const compile = parse;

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

class Parser {
  /**
   * @param {Token[]} tokens
   * @param {ParseOptions} options
   */
  constructor(tokens, options) {
    this.tokens = tokens;
    this.i = 0;
    this.options = options;
    this.registry = options.registry;
    /** @type {any} */
    this.model = { version: 1, layers: [], nodes: [], edges: [], groups: [], styles: {}, layout: {} };
    /** @type {Set<string>} */
    this.declared = new Set();
    /** @type {{ group: string | null, layer: string | null }[]} */
    this.scopes = [{ group: null, layer: null }];
  }

  get scope() {
    return this.scopes[this.scopes.length - 1];
  }

  peek(offset = 0) {
    return this.tokens[Math.min(this.i + offset, this.tokens.length - 1)];
  }

  next() {
    const t = this.tokens[this.i];
    if (t.type !== 'eof') this.i++;
    return t;
  }

  /** @param {Token} t @param {string} msg */
  fail(t, msg) {
    throw new DslError(msg, t.line, t.column);
  }

  skipNewlines() {
    while (this.peek().type === 'newline' || (this.peek().type === 'punct' && this.peek().value === ';')) this.next();
  }

  endStatement() {
    const t = this.peek();
    if (t.type === 'newline' || t.type === 'eof' || (t.type === 'punct' && (t.value === ';' || t.value === '}'))) {
      if (t.type === 'newline' || (t.type === 'punct' && t.value === ';')) this.next();
      return;
    }
    this.fail(t, `Unexpected "${t.value}"`);
  }

  parseProgram() {
    this.skipNewlines();
    while (this.peek().type !== 'eof') {
      this.parseStatement();
      this.skipNewlines();
    }
    for (const n of this.model.nodes) delete n.__auto;
    return this.model;
  }

  parseStatement() {
    const t = this.peek();
    if (t.type !== 'id') this.fail(t, `Expected a statement, got "${t.value}"`);
    const kw = t.value;
    const custom = this.registry?.dslKeywords.get(kw);
    if (custom) return this.parseCustom(kw, custom);
    switch (kw) {
      case 'layer': return this.parseLayer();
      case 'group':
      case 'box': return this.parseGroup();
      case 'style': return this.parseStyle();
      case 'layout': return this.parseLayout();
      case 'view': return this.parseView();
      case 'advanced': return this.parseAdvanced();
      default: break;
    }
    // edge chain?  id [.port] (arrow ...)
    const n1 = this.peek(1);
    const n2 = this.peek(2);
    if (n1.type === 'arrow' || (n1.type === 'punct' && n1.value === '.' && n2.type === 'id' && this.peek(3).type === 'arrow')) return this.parseEdgeChain();
    if (n1.type === 'id' || n1.type === 'string') return this.parseNode();
    if (n1.type === 'newline' || n1.type === 'eof' || n1.type === 'punct') {
      // `node id` form
      if (kw === 'node') this.fail(t, 'Expected a node id after "node"');
      this.fail(t, `Unknown statement "${kw}". Node declarations look like "<kind> <id>", edges like "a -> b"`);
    }
    this.fail(n1, `Unexpected "${n1.value}"`);
  }

  /**
   * Attributes until end of statement / block start: `key=value`, bare flags, `@layer`, "label".
   * @returns {{ attrs: Record<string, any>, label: string | undefined, layer: string | null }}
   */
  parseAttrs() {
    /** @type {Record<string, any>} */
    const attrs = {};
    /** @type {string | undefined} */
    let label;
    /** @type {string | null} */
    let layer = null;
    for (;;) {
      const t = this.peek();
      if (t.type === 'newline' || t.type === 'eof') break;
      if (t.type === 'punct' && (t.value === '{' || t.value === '}' || t.value === ';' || t.value === ':')) break;
      if (t.type === 'string') {
        this.next();
        if (label === undefined) label = t.value;
        else attrs.description = t.value;
        continue;
      }
      if (t.type === 'punct' && t.value === '@') {
        this.next();
        const id = this.next();
        if (id.type !== 'id') this.fail(id, 'Expected a layer id after "@"');
        layer = id.value;
        continue;
      }
      if (t.type === 'id') {
        this.next();
        const eq = this.peek();
        if (eq.type === 'punct' && eq.value === '=') {
          this.next();
          attrs[camelCase(t.value)] = this.parseValue();
        } else {
          attrs[camelCase(t.value)] = true;
        }
        continue;
      }
      this.fail(t, `Unexpected "${t.value}" in attributes`);
    }
    if (attrs.dashed === true) {
      attrs.dash = true;
      delete attrs.dashed;
    }
    return { attrs, label, layer };
  }

  /** @returns {any} */
  parseValue() {
    const t = this.next();
    switch (t.type) {
      case 'number': return Number(t.value);
      case 'string': return t.value;
      case 'color': return t.value;
      case 'id':
        if (t.value === 'true') return true;
        if (t.value === 'false') return false;
        if (t.value === 'null') return null;
        return t.value;
      case 'punct':
        if (t.value === '[') {
          const list = [];
          for (;;) {
            const n = this.peek();
            if (n.type === 'punct' && n.value === ']') {
              this.next();
              break;
            }
            if (n.type === 'punct' && n.value === ',') {
              this.next();
              continue;
            }
            if (n.type === 'newline') {
              this.next();
              continue;
            }
            if (n.type === 'eof') this.fail(n, 'Unterminated list');
            list.push(this.parseValue());
          }
          return list;
        }
        break;
      default: break;
    }
    this.fail(t, `Expected a value, got "${t.value}"`);
  }

  parseLayer() {
    this.next();
    const id = this.next();
    if (id.type !== 'id') this.fail(id, 'Expected a layer id');
    const { attrs, label } = this.parseAttrs();
    this.endStatement();
    const z = attrs.z;
    delete attrs.z;
    this.model.layers.push({ id: id.value, ...(typeof z === 'number' ? { z } : {}), ...(label ? { label } : {}), ...attrs });
  }

  parseLayout() {
    this.next();
    const { attrs } = this.parseAttrs();
    this.endStatement();
    Object.assign(this.model.layout, normalizeLayoutAttrs(attrs));
  }

  /** `view picking` / `view picking=true`: viewer options stored in `model.view`. */
  parseView() {
    this.next();
    const { attrs } = this.parseAttrs();
    this.endStatement();
    this.model.view = { ...(this.model.view ?? {}), ...attrs };
  }

  /**
   * `advanced { lights { ... } materials { ... } shadow ... }`, stored sparse in `model.advanced`;
   * `resolveAdvanced()` adds the defaults.
   */
  parseAdvanced() {
    this.next();
    const adv = (this.model.advanced ??= {});
    this.parseBlock('advanced', () => {
      const t = this.next();
      if (t.type === 'id' && (t.value === 'lights' || t.value === 'materials')) {
        const key = t.value;
        const list = (adv[key] ??= []);
        this.parseBlock(key, () => this.parseAdvancedEntry(key, list));
        return;
      }
      if (t.type === 'id' && t.value === 'shadow') {
        const { attrs } = this.parseAttrs();
        this.endStatement();
        adv.shadow = { ...(adv.shadow ?? {}), enabled: true, ...attrs };
        return;
      }
      this.fail(t, `Expected "lights", "materials" or "shadow" inside advanced, got "${t.value}"`);
    });
  }

  /**
   * `<Type> <name> [attrs]` declares a light or material; `<name> [attrs]` changes
   * one declared earlier (or the default `sun` / `ambient` lights).
   * @param {'lights' | 'materials'} key
   * @param {Record<string, any>[]} list
   */
  parseAdvancedEntry(key, list) {
    const what = key === 'lights' ? 'light' : 'material';
    const types = /** @type {readonly string[]} */ (key === 'lights' ? LIGHT_TYPES : MATERIAL_TYPES);
    const t = this.next();
    if (t.type !== 'id') this.fail(t, `Expected a ${what} type or name`);
    const type = canonicalType(t.value);
    const named = this.peek().type === 'id' && !(this.peek(1).type === 'punct' && this.peek(1).value === '=');
    if (type && types.includes(type) && named) {
      const name = this.next().value;
      const { attrs } = this.parseAttrs();
      this.endStatement();
      const i = list.findIndex((e) => e.name === name);
      if (i >= 0 && (list[i].type ?? type) === type) Object.assign(list[i], { type }, attrs);
      else if (i >= 0) list[i] = { type, name, ...attrs };
      else list.push({ type, name, ...attrs });
      return;
    }
    const { attrs } = this.parseAttrs();
    this.endStatement();
    const existing = list.find((e) => e.name === t.value);
    if (existing) Object.assign(existing, attrs);
    else if (key === 'lights' && DEFAULT_LIGHTS.some((l) => l.name === t.value)) list.push({ name: t.value, ...attrs });
    else this.fail(t, `Unknown ${what} type or name "${t.value}". Declare one with "<type> <name>" (${types.join(', ')})`);
  }

  /**
   * `{ statement ... }` after a keyword.
   * @param {string} name
   * @param {() => void} statement
   */
  parseBlock(name, statement) {
    const open = this.next();
    if (!(open.type === 'punct' && open.value === '{')) this.fail(open, `Expected "{" after "${name}"`);
    this.skipNewlines();
    while (!(this.peek().type === 'punct' && this.peek().value === '}')) {
      if (this.peek().type === 'eof') this.fail(this.peek(), `Unterminated block for "${name}"`);
      statement();
      this.skipNewlines();
    }
    this.next();
    this.endStatement();
  }

  parseStyle() {
    this.next();
    const sel = this.parseSelector();
    const { attrs } = this.parseAttrs();
    this.endStatement();
    this.model.styles[sel] = { ...(this.model.styles[sel] ?? {}), ...attrs };
  }

  parseSelector() {
    const t = this.next();
    if (t.type === 'id') return t.value;
    if (t.type === 'punct' && t.value === '#') {
      const id = this.next();
      return `#${id.value}`;
    }
    if (t.type === 'color') return t.value; // "#api" tokenized as a color when hex-like
    this.fail(t, 'Expected a style selector (kind, node.kind, edge.kind or #id)');
  }

  parseGroup() {
    const kw = this.next().value;
    const id = this.next();
    if (id.type !== 'id') this.fail(id, `Expected a ${kw} id`);
    const { attrs, label, layer } = this.parseAttrs();
    const { collapsed, ...rest } = attrs;
    const layoutAttrs = {};
    const other = {};
    for (const [k, v] of Object.entries(rest)) {
      if (LAYOUT_KEYS.has(k)) layoutAttrs[k] = v;
      else other[k] = v;
    }
    /** @type {any} */
    const group = {
      id: id.value,
      kind: kw === 'box' ? 'box' : 'group',
      ...(label ? { label } : {}),
      ...(layer ?? this.scope.layer ? { layer: layer ?? this.scope.layer } : {}),
      ...(this.scope.group ? { parent: this.scope.group } : {}),
      ...(Object.keys(layoutAttrs).length ? { layout: normalizeLayoutAttrs(layoutAttrs) } : {}),
      ...(collapsed !== undefined || kw === 'box' ? { collapsed: collapsed ?? kw === 'box' } : {}),
      ...other,
      children: [],
    };
    this.model.groups.push(group);
    this.declared.add(group.id);
    const open = this.peek();
    if (open.type === 'punct' && open.value === '{') {
      this.next();
      this.scopes.push({ group: group.id, layer: layer ?? this.scope.layer });
      this.skipNewlines();
      while (!(this.peek().type === 'punct' && this.peek().value === '}')) {
        if (this.peek().type === 'eof') this.fail(this.peek(), `Unterminated block for "${group.id}"`);
        this.parseStatement();
        this.skipNewlines();
      }
      this.next();
      this.scopes.pop();
    }
    this.endStatement();
  }

  parseNode() {
    const kindTok = this.next();
    const kind = kindTok.value === 'node' ? this.options.defaultKind ?? 'service' : kindTok.value;
    const id = this.next();
    if (id.type !== 'id') this.fail(id, 'Expected a node id');
    const { attrs, label, layer } = this.parseAttrs();
    this.endStatement();
    this.addNode(id.value, kind, label, attrs, layer, id);
  }

  /**
   * @param {string} id
   * @param {string} kind
   * @param {string | undefined} label
   * @param {Record<string, any>} attrs
   * @param {string | null} layer
   * @param {Token} tok
   */
  addNode(id, kind, label, attrs, layer, tok) {
    if (this.declared.has(id)) {
      const existing = this.model.nodes.find((n) => n.id === id);
      if (existing && existing.__auto) {
        Object.assign(existing, { kind, ...(label ? { label } : {}), ...attrs });
        delete existing.__auto;
        return existing;
      }
      this.fail(tok, `Duplicate id "${id}"`);
    }
    const node = {
      id,
      kind,
      ...(label ? { label } : {}),
      ...(layer ?? this.scope.layer ? { layer: layer ?? this.scope.layer } : {}),
      ...(this.scope.group ? { parent: this.scope.group } : {}),
      ...attrs,
    };
    this.model.nodes.push(node);
    this.declared.add(id);
    return node;
  }

  /** @returns {{ id: string, port?: string }} */
  parseRef() {
    const t = this.next();
    if (t.type !== 'id') this.fail(t, 'Expected an element id');
    // ports are written as id.port; ids may themselves contain dots, so only split when the port exists
    const parts = t.value.split('.');
    if (parts.length > 1 && !this.declared.has(t.value)) {
      const port = /** @type {string} */ (parts.pop());
      const id = parts.join('.');
      if (this.declared.has(id)) return { id, port };
    }
    return { id: t.value };
  }

  parseEdgeChain() {
    const first = this.peek();
    const refs = [this.parseRef()];
    const arrows = [];
    while (this.peek().type === 'arrow') {
      arrows.push(this.next().value);
      refs.push(this.parseRef());
    }
    let kind = 'call';
    let label;
    if (this.peek().type === 'punct' && this.peek().value === ':') {
      this.next();
      const k = this.next();
      if (k.type !== 'id') this.fail(k, 'Expected an edge kind after ":"');
      kind = k.value;
    }
    const parsed = this.parseAttrs();
    label = parsed.label;
    const attrs = parsed.attrs;
    this.endStatement();
    for (let i = 0; i < arrows.length; i++) {
      let a = refs[i];
      let b = refs[i + 1];
      const arrow = arrows[i];
      if (arrow === '<-') [a, b] = [b, a];
      for (const r of [a, b]) {
        if (!this.declared.has(r.id)) {
          if (this.options.strict) this.fail(first, `Undeclared element "${r.id}"`);
          const n = this.addNode(r.id, this.options.defaultKind ?? 'service', undefined, {}, null, first);
          n.__auto = true;
        } else if (this.scope.group) {
          // an edge written inside a group block pulls top-level endpoints into the group
          const el = this.model.nodes.find((n) => n.id === r.id) ?? this.model.groups.find((g) => g.id === r.id);
          if (el && !el.parent && el.id !== this.scope.group) el.parent = this.scope.group;
        }
      }
      this.model.edges.push({
        from: a.id,
        to: b.id,
        kind,
        ...(label ? { label } : {}),
        ...(a.port ? { fromPort: a.port } : {}),
        ...(b.port ? { toPort: b.port } : {}),
        ...(arrow === '<->' ? { bidirectional: true } : {}),
        ...attrs,
      });
    }
  }

  /**
   * @param {string} kw
   * @param {import('../registry.js').DslKeywordHandler} handler
   */
  parseCustom(kw, handler) {
    const t = this.next();
    const args = [];
    while (this.peek().type === 'id' && !(this.peek(1).type === 'punct' && this.peek(1).value === '=')) args.push(this.next().value);
    const { attrs, label, layer } = this.parseAttrs();
    this.endStatement();
    handler({ args, attrs: { ...attrs, ...(label ? { label } : {}), ...(layer ? { layer } : {}) }, model: this.model, scope: { ...this.scope }, line: t.line, declare: (id) => this.declared.add(id) });
    // elements the handler pushed into the model count as declared
    for (const n of this.model.nodes) this.declared.add(n.id);
    for (const g of this.model.groups) this.declared.add(g.id);
  }
}

const LAYOUT_KEYS = new Set(['layout', 'engine', 'dir', 'direction', 'routing', 'strategy', 'nodeGap', 'rankGap', 'edgeGap', 'padding', 'layerGap', 'scale', 'columns', 'iterations', 'seed', 'compact', 'headerHeight']);

/** @param {Record<string, any>} attrs */
function normalizeLayoutAttrs(attrs) {
  const out = { ...attrs };
  if (out.layout !== undefined && out.engine === undefined) {
    out.engine = out.layout;
    delete out.layout;
  }
  if (out.dir !== undefined) {
    out.direction = String(out.dir).toUpperCase();
    delete out.dir;
  }
  if (out.direction !== undefined) out.direction = String(out.direction).toUpperCase();
  return out;
}

/**
 * Flatten tree items (nested objects or path strings) into path strings.
 * Objects whose id is not path-like are kept as objects.
 * @param {any[]} items
 * @returns {any[]}
 */
export function treePaths(items) {
  /** @type {any[]} */
  const out = [];
  const walk = (list, prefix) => {
    for (const it of list ?? []) {
      if (typeof it !== 'object' || it == null) {
        out.push(prefix ? `${prefix}/${it}` : String(it));
        continue;
      }
      const seg = String(it.label ?? it.id ?? '');
      const path = prefix ? `${prefix}/${seg}` : String(it.id ?? seg);
      const simple = Object.keys(it).every((k) => ['id', 'label', 'children', 'collapsed'].includes(k)) && !it.collapsed && String(it.id ?? path) === path;
      if (!simple) {
        out.push(it);
        continue;
      }
      out.push(path);
      walk(it.children, path);
    }
  };
  walk(items, '');
  return out;
}

/**
 * Serialize a model back to DSL text (round-trips the structure, not comments).
 * @param {any} model
 */
export function stringify(model) {
  const lines = [];
  const q = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const attrsOf = (obj, skip) => {
    const parts = [];
    for (const [k, v] of Object.entries(obj)) {
      if (skip.has(k) || v === undefined || v === null) continue;
      if (v === true) parts.push(k);
      else if (v === false) continue;
      else if (typeof v === 'number') parts.push(`${k}=${v}`);
      else if (typeof v === 'string') parts.push(/^[A-Za-z0-9_#.\-/]+$/.test(v) ? `${k}=${v}` : `${k}=${q(v)}`);
      else if (Array.isArray(v)) parts.push(`${k}=[${v.map((x) => (typeof x === 'object' ? q(JSON.stringify(x)) : /^[A-Za-z0-9_-]+$/.test(String(x)) ? x : q(x))).join(', ')}]`);
      else if (typeof v === 'object') for (const [k2, v2] of Object.entries(v)) parts.push(`${k2}=${v2}`);
    }
    return parts.length ? ` ${parts.join(' ')}` : '';
  };
  for (const l of model.layers ?? []) lines.push(`layer ${l.id}${l.label ? ` ${q(l.label)}` : ''}${attrsOf(l, new Set(['id', 'label']))}`);
  if (model.layout && Object.keys(model.layout).length) lines.push(`layout${attrsOf(model.layout, new Set())}`);
  // attrsOf drops false flags, so write them explicitly
  const explicit = (obj) => Object.entries(obj).map(([k, v]) => (v === false ? ` ${k}=false` : attrsOf({ [k]: v }, new Set()))).join('');
  if (model.view && Object.keys(model.view).length) {
    const view = explicit(model.view);
    if (view) lines.push(`view${view}`);
  }
  const adv = model.advanced;
  if (adv && typeof adv === 'object') {
    const body = [];
    for (const key of ['lights', 'materials']) {
      if (!Array.isArray(adv[key]) || !adv[key].length) continue;
      body.push(`  ${key} {`);
      for (const { type, name, ...attrs } of adv[key]) body.push(`    ${type ? `${type} ${name}` : name}${explicit(attrs)}`);
      body.push('  }');
    }
    if (adv.shadow && typeof adv.shadow === 'object') {
      const { enabled, ...attrs } = adv.shadow;
      body.push(`  shadow${enabled === true ? '' : ' enabled=false'}${explicit(attrs)}`);
    }
    if (body.length) lines.push('advanced {', ...body, '}');
  }
  const nodeSkip = new Set(['id', 'kind', 'label', 'layer', 'parent', 'style', 'ports', 'items']);
  /** @param {any} n */
  const nodeExtras = (n) => {
    let out = '';
    if (Array.isArray(n.ports) && n.ports.length) {
      out += ` ports=[${n.ports.map((p) => (typeof p === 'string' ? p : [p.id, p.side, p.position].filter((v) => v !== undefined && v !== null).join('/'))).join(', ')}]`;
    }
    if (Array.isArray(n.items) && n.items.length) {
      const flat = n.kind === 'tree' ? treePaths(n.items) : n.items;
      out += ` items=[${flat.map((x) => (typeof x === 'object' ? q(JSON.stringify(x)) : /^[A-Za-z0-9_\-/.]+$/.test(String(x)) ? x : q(x))).join(', ')}]`;
    }
    return out;
  };
  const groupSkip = new Set(['id', 'kind', 'label', 'layer', 'parent', 'children', 'layout', 'collapsed', 'style']);
  const emitNode = (n, indent) => lines.push(`${indent}${n.kind ?? 'service'} ${n.id}${n.label ? ` ${q(n.label)}` : ''}${nodeExtras(n)}${attrsOf(n, nodeSkip)}${n.layer ? ` @${n.layer}` : ''}`);
  const emitGroup = (g, indent) => {
    const kw = g.kind === 'box' ? 'box' : 'group';
    const layout = g.layout ? attrsOf(g.layout, new Set()) : '';
    const collapsed = g.collapsed && kw !== 'box' ? ' collapsed' : '';
    lines.push(`${indent}${kw} ${g.id}${g.label ? ` ${q(g.label)}` : ''}${layout}${collapsed}${attrsOf(g, groupSkip)}${g.layer ? ` @${g.layer}` : ''} {`);
    for (const n of model.nodes ?? []) if (n.parent === g.id || (g.children ?? []).includes(n.id)) emitNode(n, `${indent}  `);
    for (const c of model.groups ?? []) if (c.parent === g.id || (g.children ?? []).includes(c.id)) emitGroup(c, `${indent}  `);
    lines.push(`${indent}}`);
  };
  const inGroup = new Set();
  for (const g of model.groups ?? []) for (const c of g.children ?? []) inGroup.add(c);
  for (const n of model.nodes ?? []) if (!n.parent && !inGroup.has(n.id)) emitNode(n, '');
  for (const g of model.groups ?? []) if (!g.parent && !inGroup.has(g.id)) emitGroup(g, '');
  const edgeSkip = new Set(['id', 'from', 'to', 'kind', 'label', 'fromPort', 'toPort', 'bidirectional', 'style']);
  for (const e of model.edges ?? []) {
    const a = e.fromPort ? `${e.from}.${e.fromPort}` : e.from;
    const b = e.toPort ? `${e.to}.${e.toPort}` : e.to;
    lines.push(`${a} ${e.bidirectional ? '<->' : '->'} ${b}${e.kind && e.kind !== 'call' ? ` : ${e.kind}` : ''}${e.label ? ` ${q(e.label)}` : ''}${attrsOf(e, edgeSkip)}`);
  }
  for (const [sel, st] of Object.entries(model.styles ?? {})) lines.push(`style ${sel}${attrsOf(st, new Set())}`);
  return `${lines.join('\n')}\n`;
}
