// SPDX-License-Identifier: Apache-2.0

/**
 * Flatten tree items (nested objects or path strings) into path strings.
 * Objects whose id is not path-like are kept as objects.
 */
export function treePaths(items: any[]): any[] {
  const out: any[] = [];
  const walk = (list: any[] | undefined, prefix: string): void => {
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
 */
export function stringify(model: any): string {
  const lines: string[] = [];
  const q = (s: unknown): string => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const attrsOf = (obj: Record<string, any>, skip: Set<string>): string => {
    const parts: string[] = [];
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
  const explicit = (obj: Record<string, any>): string => Object.entries(obj).map(([k, v]) => (v === false ? ` ${k}=false` : attrsOf({ [k]: v }, new Set()))).join('');
  if (model.view && Object.keys(model.view).length) {
    const view = explicit(model.view);
    if (view) lines.push(`view${view}`);
  }
  const adv = model.advanced;
  if (adv && typeof adv === 'object') {
    const body: string[] = [];
    for (const key of ['lights', 'materials']) {
      if (!Array.isArray(adv[key]) || !adv[key].length) continue;
      body.push(`  ${key} {`);
      for (const { type, name, ...attrs } of adv[key]) body.push(`    ${type ? `${type} ${name}` : name}${explicit(attrs)}`);
      body.push('  }');
    }
    // settings statements: the bare keyword turns the section on
    for (const [key, keyword] of [['shadow', 'shadow'], ['toneMapping', 'tone-mapping'], ['environment', 'environment'], ['fog', 'fog'], ['ground', 'ground'], ['bloom', 'bloom']]) {
      const section = adv[key];
      if (!section || typeof section !== 'object') continue;
      const { enabled, ...attrs } = section;
      body.push(`  ${keyword}${enabled === true ? '' : ' enabled=false'}${explicit(attrs)}`);
    }
    if (adv.flags && typeof adv.flags === 'object' && Object.keys(adv.flags).length) body.push(`  flags${explicit(adv.flags)}`);
    if (body.length) lines.push('advanced {', ...body, '}');
  }
  const nodeSkip = new Set(['id', 'kind', 'label', 'layer', 'parent', 'style', 'ports', 'items']);
  const nodeExtras = (n: any): string => {
    let out = '';
    if (Array.isArray(n.ports) && n.ports.length) {
      out += ` ports=[${n.ports.map((p: any) => (typeof p === 'string' ? p : [p.id, p.side, p.position].filter((v) => v !== undefined && v !== null).join('/'))).join(', ')}]`;
    }
    if (Array.isArray(n.items) && n.items.length) {
      const flat = n.kind === 'tree' ? treePaths(n.items) : n.items;
      out += ` items=[${flat.map((x: any) => (typeof x === 'object' ? q(JSON.stringify(x)) : /^[A-Za-z0-9_\-/.]+$/.test(String(x)) ? x : q(x))).join(', ')}]`;
    }
    return out;
  };
  const groupSkip = new Set(['id', 'kind', 'label', 'layer', 'parent', 'children', 'layout', 'collapsed', 'style']);
  const emitNode = (n: any, indent: string): number => lines.push(`${indent}${n.kind ?? 'service'} ${n.id}${n.label ? ` ${q(n.label)}` : ''}${nodeExtras(n)}${attrsOf(n, nodeSkip)}${n.layer ? ` @${n.layer}` : ''}`);
  const emitGroup = (g: any, indent: string): void => {
    const kw = g.kind === 'box' ? 'box' : 'group';
    const layout = g.layout ? attrsOf(g.layout, new Set()) : '';
    const collapsed = g.collapsed && kw !== 'box' ? ' collapsed' : '';
    lines.push(`${indent}${kw} ${g.id}${g.label ? ` ${q(g.label)}` : ''}${layout}${collapsed}${attrsOf(g, groupSkip)}${g.layer ? ` @${g.layer}` : ''} {`);
    for (const n of model.nodes ?? []) if (n.parent === g.id || (g.children ?? []).includes(n.id)) emitNode(n, `${indent}  `);
    for (const c of model.groups ?? []) if (c.parent === g.id || (g.children ?? []).includes(c.id)) emitGroup(c, `${indent}  `);
    lines.push(`${indent}}`);
  };
  const inGroup = new Set<string>();
  for (const g of model.groups ?? []) for (const c of g.children ?? []) inGroup.add(c);
  for (const n of model.nodes ?? []) if (!n.parent && !inGroup.has(n.id)) emitNode(n, '');
  for (const g of model.groups ?? []) if (!g.parent && !inGroup.has(g.id)) emitGroup(g, '');
  const edgeSkip = new Set(['id', 'from', 'to', 'kind', 'label', 'fromPort', 'toPort', 'bidirectional', 'style']);
  for (const e of model.edges ?? []) {
    const a = e.fromPort ? `${e.from}.${e.fromPort}` : e.from;
    const b = e.toPort ? `${e.to}.${e.toPort}` : e.to;
    lines.push(`${a} ${e.bidirectional ? '<->' : '->'} ${b}${e.kind && e.kind !== 'call' ? ` : ${e.kind}` : ''}${e.label ? ` ${q(e.label)}` : ''}${attrsOf(e, edgeSkip)}`);
  }
  for (const [sel, st] of Object.entries<Record<string, any>>(model.styles ?? {})) lines.push(`style ${sel}${attrsOf(st, new Set())}`);
  return `${lines.join('\n')}\n`;
}
