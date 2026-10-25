// SPDX-License-Identifier: Apache-2.0
import { stackMicroLayout, queueMicroLayout, topicMicroLayout, treeMicroLayout } from '../layout/micro/index.js';
import { uid } from '../util/ids.js';
import type { KindDefinition, Registry } from '../registry.js';
import type { SystemGraph } from '../model/graph.js';

/**
 * Data-structure primitives: compound nodes with a schema, a micro layout and
 * runtime operations. Register your own with `registry.registerPrimitive()`.
 */

const asItem = (item: any) => (item == null ? { id: uid('item'), label: '' } : item);

export const stackPrimitive: KindDefinition = {
  kind: 'stack',
  shape: 'frame',
  width: 96,
  height: 150,
  depth: 24,
  defaults: {},
  schema: { items: { type: 'array' }, capacity: { type: 'integer', description: 'optional: fixed number of frame slots' } },
  layout: stackMicroLayout,
  ops: {
    /** Push a frame. */
    push(node, item) {
      const it = asItem(item);
      node.items = [...(node.items ?? []), it];
      return { pushed: it, depth: node.items.length };
    },
    /** Pop the top frame. */
    pop(node) {
      const items = [...(node.items ?? [])];
      const popped = items.pop();
      node.items = items;
      return { popped, depth: items.length };
    },
    peek(node) {
      const items = node.items ?? [];
      return { top: items[items.length - 1], depth: items.length };
    },
    clear(node) {
      node.items = [];
      return { depth: 0 };
    },
  },
};

export const queuePrimitive: KindDefinition = {
  kind: 'queue',
  shape: 'bar',
  width: 150,
  height: 54,
  depth: 20,
  defaults: {},
  schema: { items: { type: 'array' }, capacity: { type: 'integer', description: 'optional: bound; enqueue past it overflows' }, deadLetter: { type: 'string', description: 'node id receiving overflow' } },
  layout: queueMicroLayout,
  ops: {
    /** Append an item; reports overflow instead of growing past capacity. */
    enqueue(node, item) {
      const it = asItem(item);
      const items = node.items ?? [];
      if (node.capacity && items.length >= node.capacity) {
        return { overflow: it, depth: items.length, deadLetter: (node as any).deadLetter };
      }
      node.items = [...items, it];
      return { enqueued: it, depth: node.items.length };
    },
    /** Remove the head item. */
    dequeue(node) {
      const items = [...(node.items ?? [])];
      const dequeued = items.shift();
      node.items = items;
      return { dequeued, depth: items.length };
    },
    peek(node) {
      return { head: (node.items ?? [])[0], depth: (node.items ?? []).length };
    },
    clear(node) {
      node.items = [];
      return { depth: 0 };
    },
  },
};

export const topicPrimitive: KindDefinition = {
  kind: 'topic',
  aliases: ['bus'],
  shape: 'bar',
  width: 180,
  height: 28,
  depth: 16,
  schema: { partitions: { type: 'integer' } },
  layout: topicMicroLayout,
  ops: {
    /** Fan a message out to subscribers; the visualization emits one traversal per outgoing edge. */
    publish(node, item) {
      const it = asItem(item);
      (node as any).lastMessage = it;
      return { fanout: true, item: it };
    },
    /** `publish` edges arrive as `enqueue` operations. */
    enqueue(node, item) {
      return topicPrimitive.ops!.publish(node, item);
    },
    /** Consuming from a topic does not remove anything. */
    dequeue() {
      return {};
    },
  },
};

function findTreeItem(items: any[], id: string): { list: any[]; index: number } | null {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const itId = String(it && typeof it === 'object' ? it.id ?? it.label : it);
    if (itId === id) return { list: items, index: i };
    if (it && typeof it === 'object' && Array.isArray(it.children)) {
      const r = findTreeItem(it.children, id);
      if (r) return r;
    }
  }
  return null;
}

export const treePrimitive: KindDefinition = {
  kind: 'tree',
  shape: 'rounded',
  width: 160,
  height: 120,
  depth: 12,
  schema: { items: { type: 'array', description: 'nested { id, label, children }' }, collapsed: { type: 'array', description: 'ids of collapsed subtrees' } },
  layout: treeMicroLayout,
  ops: {
    /** Insert an item under a parent (root when parentId is omitted). Path-string items are supported. */
    insert(node, item, parentId) {
      const it: any = item && typeof item === 'object' ? { ...item } : { id: String(item ?? uid('n')), label: String(item ?? '') };
      it.id ??= uid('n');
      const items: any[] = structuredClone(node.items ?? []);
      if (parentId == null) items.push(it);
      else {
        const f = findTreeItem(items, String(parentId));
        const parent = f ? f.list[f.index] : undefined;
        if (parent && typeof parent === 'object') {
          (parent.children ??= []).push(it);
        } else if (parent !== undefined || items.some((x) => typeof x === 'string' && x.startsWith(`${parentId}/`))) {
          // path mode: the parent is a path string (or a prefix of one); keep items as paths
          const last = String(it.id).split('/').pop();
          it.id = `${parentId}/${last}`;
          items.push(it.id);
        } else throw new Error(`tree: unknown parent "${parentId}"`);
      }
      node.items = items;
      return { inserted: it };
    },
    remove(node, id) {
      const key = String(id);
      let items: any[] = structuredClone(node.items ?? []);
      const before = items.length;
      items = items.filter((x) => !(typeof x === 'string' && (x === key || x.startsWith(`${key}/`))));
      const f = findTreeItem(items, key);
      let removed: any = items.length !== before ? key : null;
      if (f) [removed] = f.list.splice(f.index, 1);
      if (removed === null) return { removed: null };
      node.items = items;
      return { removed };
    },
    expand(node, id) {
      (node as any).collapsed = ((node as any).collapsed ?? []).filter((c: any) => c !== id);
      return { collapsed: (node as any).collapsed };
    },
    collapse(node, id) {
      const set = new Set<any>((node as any).collapsed ?? []);
      set.add(id);
      (node as any).collapsed = [...set];
      return { collapsed: (node as any).collapsed };
    },
    toggle(node, id) {
      const set = new Set<any>((node as any).collapsed ?? []);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      (node as any).collapsed = [...set];
      return { collapsed: (node as any).collapsed };
    },
  },
};

/**
 * Box: a collapsed group shown as a single node. Expand / collapse are graph
 * operations (`viz.expand(id)`), this definition only provides the size.
 */
export const boxPrimitive: KindDefinition = {
  kind: 'box',
  shape: 'box',
  width: 130,
  height: 56,
  depth: 28,
  schema: { children: { type: 'array' } },
};

export const builtinPrimitives: KindDefinition[] = [stackPrimitive, queuePrimitive, topicPrimitive, treePrimitive, boxPrimitive];

/** Register the built-in primitives (idempotent). */
export function installBuiltinPrimitives(registry: Registry): Registry {
  for (const p of builtinPrimitives) if (!registry.kinds.has(p.kind)) registry.registerPrimitive(p);
  return registry;
}

/** Apply a primitive operation to a node of the graph and emit a change. */
export function applyPrimitiveOp(graph: SystemGraph, registry: Registry, nodeId: string, op: string, args: any[] = []): any {
  const node = graph.nodes.get(nodeId);
  if (!node) throw new Error(`Unknown node "${nodeId}"`);
  const kind = registry.getKind(node.kind);
  const fn = kind.ops?.[op];
  if (!fn) throw new Error(`Kind "${node.kind}" has no operation "${op}"`);
  const result = fn(node, ...args);
  graph.updateNode(nodeId, { items: node.items });
  return result;
}
