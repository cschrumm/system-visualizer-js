// SPDX-License-Identifier: Apache-2.0
import { camelCase } from '../util/ids.js';
import { canonicalType, LIGHT_TYPES, MATERIAL_TYPES, DEFAULT_LIGHTS, TONE_MAPPING_TYPES, ENVIRONMENT_PRESETS } from '../model/advanced.js';
import { tokenize, DslError } from './tokenize.js';
import { strictIssues } from '../model/strict.js';
import type { Token } from './tokenize.js';
import type { Registry, DslKeywordHandler } from '../registry.js';

/** Statements in `advanced { }` that set one section's settings, by model key. */
const SETTINGS_STATEMENTS = new Set(['shadow', 'toneMapping', 'environment', 'fog', 'ground', 'bloom']);

export interface ParseOptions {
  /** provides custom keywords and kinds */
  registry?: Registry;
  /**
   * catch typos and dangling references: undeclared edge endpoints (instead of
   * auto-declaring them), unknown attributes, node kinds and edge kinds, and
   * unknown layers and groups. The first problem throws a `DslError` at the
   * statement it comes from
   */
  strict?: boolean;
  defaultKind?: string;
}

/**
 * Parse DSL text into a (loose) model. Pass the result to `viz.load()` or `normalizeModel()`.
 */
export function parse(source: string, options: ParseOptions = {}): any {
  const tokens = tokenize(source);
  const p = new Parser(tokens, options);
  return p.parseProgram();
}

/** Alias of {@link parse}. */
export const compile = parse;

class Parser {
  tokens: Token[];
  i = 0;
  options: ParseOptions;
  registry: Registry | undefined;
  model: any = { version: 1, layers: [], nodes: [], edges: [], groups: [], styles: {}, layout: {} };
  declared: Set<string> = new Set();
  /** statement token of each element, for strict-mode error positions */
  origins = new WeakMap<object, Token>();
  scopes: { group: string | null; layer: string | null }[] = [{ group: null, layer: null }];

  constructor(tokens: Token[], options: ParseOptions) {
    this.tokens = tokens;
    this.options = options;
    this.registry = options.registry;
  }

  get scope(): { group: string | null; layer: string | null } {
    return this.scopes[this.scopes.length - 1];
  }

  peek(offset = 0): Token {
    return this.tokens[Math.min(this.i + offset, this.tokens.length - 1)];
  }

  next(): Token {
    const t = this.tokens[this.i];
    if (t.type !== 'eof') this.i++;
    return t;
  }

  fail(t: Token, msg: string): never {
    throw new DslError(msg, t.line, t.column);
  }

  skipNewlines(): void {
    while (this.peek().type === 'newline' || (this.peek().type === 'punct' && this.peek().value === ';')) this.next();
  }

  endStatement(): void {
    const t = this.peek();
    if (t.type === 'newline' || t.type === 'eof' || (t.type === 'punct' && (t.value === ';' || t.value === '}'))) {
      if (t.type === 'newline' || (t.type === 'punct' && t.value === ';')) this.next();
      return;
    }
    this.fail(t, `Unexpected "${t.value}"`);
  }

  parseProgram(): any {
    this.skipNewlines();
    while (this.peek().type !== 'eof') {
      this.parseStatement();
      this.skipNewlines();
    }
    for (const n of this.model.nodes) delete n.__auto;
    if (this.options.strict) this.checkStrict();
    return this.model;
  }

  /** Strict mode: check the parsed model and report the first issue at its statement. */
  checkStrict(): void {
    const issue = strictIssues(this.model, { registry: this.registry, references: true })[0];
    if (!issue) return;
    const m = /^(layers|nodes|edges|groups)\[(\d+)\]/.exec(issue.path);
    const el = m ? this.model[m[1]][Number(m[2])] : null;
    const tok = (el && this.origins.get(el)) ?? this.tokens[0];
    const where = !m ? issue.path : m[1] === 'edges' ? `edge "${el.from} -> ${el.to}"` : `${m[1].slice(0, -1)} "${el.id}"`;
    this.fail(tok, `${where ? `${where}: ` : ''}${issue.message}`);
  }

  parseStatement(): void {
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
   */
  parseAttrs(): { attrs: Record<string, any>; label: string | undefined; layer: string | null } {
    const attrs: Record<string, any> = {};
    let label: string | undefined;
    let layer: string | null = null;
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

  parseValue(): any {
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
          const list: any[] = [];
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

  parseLayer(): void {
    this.next();
    const id = this.next();
    if (id.type !== 'id') this.fail(id, 'Expected a layer id');
    const { attrs, label } = this.parseAttrs();
    this.endStatement();
    const z = attrs.z;
    delete attrs.z;
    const layer = { id: id.value, ...(typeof z === 'number' ? { z } : {}), ...(label ? { label } : {}), ...attrs };
    this.model.layers.push(layer);
    this.origins.set(layer, id);
  }

  parseLayout(): void {
    this.next();
    const { attrs } = this.parseAttrs();
    this.endStatement();
    Object.assign(this.model.layout, normalizeLayoutAttrs(attrs));
  }

  /** `view picking` / `view picking=true`: viewer options stored in `model.view`. */
  parseView(): void {
    this.next();
    const { attrs } = this.parseAttrs();
    this.endStatement();
    this.model.view = { ...(this.model.view ?? {}), ...attrs };
  }

  /**
   * `advanced { lights { ... } materials { ... } shadow ... tone-mapping ... flags ... }`, stored
   * sparse in `model.advanced`; `resolveAdvanced()` adds the defaults.
   */
  parseAdvanced(): void {
    this.next();
    const adv: Record<string, any> = (this.model.advanced ??= {});
    this.parseBlock('advanced', () => {
      const t = this.next();
      if (t.type === 'id' && (t.value === 'lights' || t.value === 'materials')) {
        const key = t.value;
        const list: Record<string, any>[] = (adv[key] ??= []);
        this.parseBlock(key, () => this.parseAdvancedEntry(key, list));
        return;
      }
      // settings statements: writing one turns the section on (`shadow`, `bloom strength=1`)
      const section = t.type === 'id' ? camelCase(t.value) : '';
      if (SETTINGS_STATEMENTS.has(section)) {
        const { attrs } = this.parseAttrs();
        this.endStatement();
        // a bare operator or preset names it: `tone-mapping agx`, `environment room`
        const names: readonly string[] = section === 'toneMapping' ? TONE_MAPPING_TYPES : section === 'environment' ? ENVIRONMENT_PRESETS : [];
        const named = names.find((n) => attrs[n] === true);
        if (named) delete attrs[named];
        const name = named ? { [section === 'toneMapping' ? 'type' : 'preset']: named } : {};
        adv[section] = { ...(adv[section] ?? {}), enabled: true, ...name, ...attrs };
        return;
      }
      // `flags picking=false`: viewer switches (a bare name turns it on)
      if (t.type === 'id' && t.value === 'flags') {
        const { attrs } = this.parseAttrs();
        this.endStatement();
        adv.flags = { ...(adv.flags ?? {}), ...attrs };
        return;
      }
      this.fail(t, `Expected "lights", "materials", "shadow", "tone-mapping", "environment", "fog", "ground", "bloom" or "flags" inside advanced, got "${t.value}"`);
    });
  }

  /**
   * `<Type> <name> [attrs]` declares a light or material; `<name> [attrs]` changes
   * one declared earlier (or the default `sun` / `ambient` lights).
   */
  parseAdvancedEntry(key: 'lights' | 'materials', list: Record<string, any>[]): void {
    const what = key === 'lights' ? 'light' : 'material';
    const types: readonly string[] = key === 'lights' ? LIGHT_TYPES : MATERIAL_TYPES;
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
   */
  parseBlock(name: string, statement: () => void): void {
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

  parseStyle(): void {
    this.next();
    const sel = this.parseSelector();
    const { attrs } = this.parseAttrs();
    this.endStatement();
    this.model.styles[sel] = { ...(this.model.styles[sel] ?? {}), ...attrs };
  }

  parseSelector(): string {
    const t = this.next();
    if (t.type === 'id') return t.value;
    if (t.type === 'punct' && t.value === '#') {
      const id = this.next();
      return `#${id.value}`;
    }
    if (t.type === 'color') return t.value; // "#api" tokenized as a color when hex-like
    this.fail(t, 'Expected a style selector (kind, node.kind, edge.kind or #id)');
  }

  parseGroup(): void {
    const kw = this.next().value;
    const id = this.next();
    if (id.type !== 'id') this.fail(id, `Expected a ${kw} id`);
    const { attrs, label, layer } = this.parseAttrs();
    const { collapsed, ...rest } = attrs;
    const layoutAttrs: Record<string, any> = {};
    const other: Record<string, any> = {};
    for (const [k, v] of Object.entries(rest)) {
      if (LAYOUT_KEYS.has(k)) layoutAttrs[k] = v;
      else other[k] = v;
    }
    const group: any = {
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
    this.origins.set(group, id);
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

  parseNode(): void {
    const kindTok = this.next();
    const kind = kindTok.value === 'node' ? this.options.defaultKind ?? 'service' : kindTok.value;
    const id = this.next();
    if (id.type !== 'id') this.fail(id, 'Expected a node id');
    const { attrs, label, layer } = this.parseAttrs();
    this.endStatement();
    this.addNode(id.value, kind, label, attrs, layer, id);
  }

  addNode(id: string, kind: string, label: string | undefined, attrs: Record<string, any>, layer: string | null, tok: Token): any {
    if (this.declared.has(id)) {
      const existing = this.model.nodes.find((n: any) => n.id === id);
      if (existing && existing.__auto) {
        Object.assign(existing, { kind, ...(label ? { label } : {}), ...attrs });
        delete existing.__auto;
        return existing;
      }
      this.fail(tok, `Duplicate id "${id}"`);
    }
    const node: any = {
      id,
      kind,
      ...(label ? { label } : {}),
      ...(layer ?? this.scope.layer ? { layer: layer ?? this.scope.layer } : {}),
      ...(this.scope.group ? { parent: this.scope.group } : {}),
      ...attrs,
    };
    this.model.nodes.push(node);
    this.origins.set(node, tok);
    this.declared.add(id);
    return node;
  }

  parseRef(): { id: string; port?: string } {
    const t = this.next();
    if (t.type !== 'id') this.fail(t, 'Expected an element id');
    // ports are written as id.port; ids may themselves contain dots, so only split when the port exists
    const parts = t.value.split('.');
    if (parts.length > 1 && !this.declared.has(t.value)) {
      const port = parts.pop() as string;
      const id = parts.join('.');
      if (this.declared.has(id)) return { id, port };
    }
    return { id: t.value };
  }

  parseEdgeChain(): void {
    const first = this.peek();
    const refs = [this.parseRef()];
    const arrows: string[] = [];
    while (this.peek().type === 'arrow') {
      arrows.push(this.next().value);
      refs.push(this.parseRef());
    }
    let kind = 'call';
    let label: string | undefined;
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
          const el = this.model.nodes.find((n: any) => n.id === r.id) ?? this.model.groups.find((g: any) => g.id === r.id);
          if (el && !el.parent && el.id !== this.scope.group) el.parent = this.scope.group;
        }
      }
      const edge = {
        from: a.id,
        to: b.id,
        kind,
        ...(label ? { label } : {}),
        ...(a.port ? { fromPort: a.port } : {}),
        ...(b.port ? { toPort: b.port } : {}),
        ...(arrow === '<->' ? { bidirectional: true } : {}),
        ...attrs,
      };
      this.model.edges.push(edge);
      this.origins.set(edge, first);
    }
  }

  parseCustom(kw: string, handler: DslKeywordHandler): void {
    const t = this.next();
    const args: string[] = [];
    while (this.peek().type === 'id' && !(this.peek(1).type === 'punct' && this.peek(1).value === '=')) args.push(this.next().value);
    const { attrs, label, layer } = this.parseAttrs();
    this.endStatement();
    handler({ args, attrs: { ...attrs, ...(label ? { label } : {}), ...(layer ? { layer } : {}) }, model: this.model, scope: { ...this.scope }, line: t.line, declare: (id: string) => this.declared.add(id) });
    // elements the handler pushed into the model count as declared
    for (const n of this.model.nodes) this.declared.add(n.id);
    for (const g of this.model.groups) this.declared.add(g.id);
    for (const key of ['layers', 'nodes', 'edges', 'groups']) {
      for (const el of this.model[key]) if (el && typeof el === 'object' && !this.origins.has(el)) this.origins.set(el, t);
    }
  }
}

const LAYOUT_KEYS = new Set(['layout', 'engine', 'dir', 'direction', 'routing', 'strategy', 'nodeGap', 'rankGap', 'edgeGap', 'padding', 'layerGap', 'scale', 'columns', 'iterations', 'seed', 'compact', 'headerHeight']);

function normalizeLayoutAttrs(attrs: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = { ...attrs };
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
