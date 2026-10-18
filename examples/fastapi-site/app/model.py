"""The scene model and a live mirror that applies structural events."""
from __future__ import annotations

import copy
import json
from typing import Any

from .config import SCENE_PATH

StructuralEvent = dict[str, Any]


def load_scene(path=SCENE_PATH) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


class LiveModel:
    """Mirror of the model as the client sees it after structural events."""

    def __init__(self, scene: dict):
        self.base = copy.deepcopy(scene)
        self.reset()

    def reset(self) -> None:
        self.layers: dict[str, dict] = {l["id"]: copy.deepcopy(l) for l in self.base.get("layers", [])}
        self.nodes: dict[str, dict] = {n["id"]: copy.deepcopy(n) for n in self.base.get("nodes", [])}
        self.groups: dict[str, dict] = {g["id"]: copy.deepcopy(g) for g in self.base.get("groups", [])}
        for g in self.groups.values():
            g.setdefault("children", [])
        self.edges: dict[str, dict] = {}
        for e in self.base.get("edges", []):
            self.add_edge(copy.deepcopy(e))
        self.styles = copy.deepcopy(self.base.get("styles", {}))
        self.layout = copy.deepcopy(self.base.get("layout", {}))

    # ------------------------------------------------------------- queries
    def element(self, id: str) -> dict | None:
        return self.nodes.get(id) or self.groups.get(id)

    def has(self, id: str) -> bool:
        return id in self.nodes or id in self.groups

    def node_ids(self) -> set[str]:
        return set(self.nodes)

    def default_layer(self) -> str:
        layers = sorted(self.layers.values(), key=lambda l: l.get("z", 0))
        return layers[0]["id"] if layers else "default"

    def layer_of(self, id: str) -> str:
        el = self.element(id)
        while el is not None:
            if el.get("layer"):
                return el["layer"]
            el = self.groups.get(el.get("parent") or "")
        return self.default_layer()

    def find_edge(self, frm: str, to: str, kind: str | None = None) -> dict | None:
        fallback = None
        for e in self.edges.values():
            if e["from"] == frm and e["to"] == to:
                if kind is None or e.get("kind", "call") == kind:
                    return e
                fallback = fallback or e
            if e.get("bidirectional") and e["from"] == to and e["to"] == frm:
                fallback = fallback or e
        return fallback

    def has_edge(self, frm: str, to: str, kind: str | None = None) -> bool:
        return self.find_edge(frm, to, kind) is not None

    def edge_keys(self) -> set[tuple[str, str, str]]:
        return {(e["from"], e["to"], e.get("kind", "call")) for e in self.edges.values()}

    def workers(self) -> list[str]:
        """Nodes that consume from the orders queue (base worker + scaled-out ones)."""
        return [e["to"] for e in self.edges.values() if e["from"] == "orders" and e.get("kind") == "consume"]

    # ----------------------------------------------------------- mutations
    def add_edge(self, edge: dict) -> dict:
        if not self.has(edge["from"]) or not self.has(edge["to"]):
            raise KeyError(f"unknown edge endpoint in {edge['from']}->{edge['to']}")
        edge = dict(edge)
        edge.setdefault("kind", "call")
        if not edge.get("id"):
            base = f"{edge['from']}->{edge['to']}"
            eid, n = base, 2
            while eid in self.edges or self.has(eid):
                eid = f"{base}#{n}"
                n += 1
            edge["id"] = eid
        self.edges[edge["id"]] = edge
        return edge

    def add_node(self, node: dict) -> dict:
        if self.has(node["id"]):
            raise KeyError(f"element {node['id']} already exists")
        node = dict(node)
        node.setdefault("kind", "service")
        parent = node.get("parent")
        if parent:
            if parent not in self.groups:
                raise KeyError(f"unknown group {parent}")
            self.groups[parent]["children"].append(node["id"])
        node.setdefault("layer", self.layer_of(parent) if parent else self.default_layer())
        self.nodes[node["id"]] = node
        return node

    def remove_node(self, id: str) -> bool:
        node = self.nodes.pop(id, None)
        if node is None:
            return False
        for eid in [k for k, e in self.edges.items() if e["from"] == id or e["to"] == id]:
            del self.edges[eid]
        parent = node.get("parent")
        if parent and parent in self.groups:
            children = self.groups[parent]["children"]
            if id in children:
                children.remove(id)
        return True

    def apply(self, event: StructuralEvent) -> bool:
        """Apply a structural event; returns True when handled."""
        t = event.get("type")
        if t == "node.add":
            self.add_node(event["node"])
        elif t == "node.update":
            self.nodes[event["id"]].update(event.get("patch", {}))
        elif t == "node.remove":
            self.remove_node(event["id"])
        elif t == "edge.add":
            self.add_edge(event["edge"])
        elif t == "edge.remove":
            self.edges.pop(event["id"], None)
        elif t in ("group.expand", "group.collapse", "group.toggle"):
            g = self.groups[event["id"]]
            g["collapsed"] = {"group.expand": False, "group.collapse": True}.get(t, not g.get("collapsed", False))
        elif t == "layer.add":
            layer = dict(event["layer"])
            layer.setdefault("z", max((l.get("z", 0) for l in self.layers.values()), default=-1) + 1)
            self.layers[layer["id"]] = layer
        elif t == "primitive.op":
            self._apply_op(event["id"], event["op"], event.get("args") or [])
        else:
            return False
        return True

    def _apply_op(self, id: str, op: str, args: list) -> None:
        node = self.nodes[id]
        items = list(node.get("items") or [])
        if op in ("push", "enqueue"):
            cap = node.get("capacity")
            if op == "enqueue" and cap and len(items) >= cap:
                return
            items.append(args[0] if args else {"id": f"item-{len(items) + 1}"})
        elif op == "pop":
            if items:
                items.pop()
        elif op == "dequeue":
            if items:
                items.pop(0)
        elif op == "clear":
            items = []
        elif op == "insert":
            item = args[0] if args else {}
            parent = args[1] if len(args) > 1 else None
            path = item["id"] if isinstance(item, dict) else str(item)
            if parent:
                path = f"{parent}/{str(path).split('/')[-1]}"
            if path not in items:
                items.append(path)
        elif op == "remove":
            key = str(args[0]) if args else ""
            items = [x for x in items if not (isinstance(x, str) and (x == key or x.startswith(key + "/")))]
        node["items"] = items

    # -------------------------------------------------------------- output
    def to_json(self) -> dict:
        return {
            "version": 1,
            "layers": sorted((copy.deepcopy(l) for l in self.layers.values()), key=lambda l: l.get("z", 0)),
            "nodes": [copy.deepcopy(n) for n in self.nodes.values()],
            "groups": [copy.deepcopy(g) for g in self.groups.values()],
            "edges": [copy.deepcopy(e) for e in self.edges.values()],
            "styles": copy.deepcopy(self.styles),
            "layout": copy.deepcopy(self.layout),
        }
