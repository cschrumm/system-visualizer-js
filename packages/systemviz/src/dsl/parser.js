// SPDX-License-Identifier: Apache-2.0
import { camelCase } from '../util/ids.js';
import { canonicalType, LIGHT_TYPES, MATERIAL_TYPES, DEFAULT_LIGHTS } from '../model/advanced.js';
import { tokenize, DslError } from './tokenize.js';

/** @typedef {import('./tokenize.js').Token} Token */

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
