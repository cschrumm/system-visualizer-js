using System.Text.Json.Nodes;

namespace AdvancedSample.Tests;

/// <summary>
/// A small C# mirror of what systemviz does with the wire stream: edges by id (<c>{from}->{to}</c>),
/// a reply travelling back along its call or write edge, <c>node.remove</c> dropping incident edges,
/// queue items enqueued when a publish/enqueue particle lands (t + duration, on the 0.1 ms grid) and
/// dequeued when a consume particle starts; a move (a DLQ sending a message back) does both. It
/// records every inconsistency instead of throwing.
/// </summary>
internal sealed class StreamMirror
{
    private readonly HashSet<string> _nodes = [];
    private readonly HashSet<string> _everAdded = [];
    private readonly Dictionary<string, (string From, string To, string Kind)> _edges = [];
    private readonly Dictionary<string, LinkedList<(string Payload, double LandedAt)>> _queues = [];
    private readonly PriorityQueue<(string Queue, string Payload, double At), (double At, long Seq)> _landings = new();
    private readonly List<(string Edge, double End)> _inFlight = [];
    private readonly double _slack;
    private double _lastT;
    private long _seq;

    public StreamMirror(JsonObject model, double deliverySlack)
    {
        _slack = deliverySlack;
        foreach (var node in model["nodes"]!.AsArray().OfType<JsonObject>())
        {
            var id = (string)node["id"]!;
            _nodes.Add(id);
            _everAdded.Add(id);
            if ((string?)node["kind"] == "queue")
                _queues[id] = new(((node["items"] as JsonArray) ?? []).Select(i => ((string)i!, double.NegativeInfinity)));
        }
        foreach (var edge in model["edges"]!.AsArray().OfType<JsonObject>())
        {
            var (from, to) = ((string)edge["from"]!, (string)edge["to"]!);
            _edges[(string?)edge["id"] ?? $"{from}->{to}"] = (from, to, (string?)edge["kind"] ?? "call");
        }
    }

    /// <summary>Problems found, by category (route, lifetime, ids, order, empty, fifo, slack, checkpoint) and sim time.</summary>
    public List<(string Category, double T, string Message)> Problems { get; } = [];

    public int Traversals { get; private set; }

    public int Consumes { get; private set; }

    /// <summary>Move hops: dead letters sent back from a DLQ to its queue.</summary>
    public int Moves { get; private set; }

    public int Checkpoints { get; private set; }

    /// <summary>Deepest visual queue seen, to show the run was not trivial.</summary>
    public int MaxDepth { get; private set; }

    public IEnumerable<string> ProblemsIn(params string[] categories) =>
        Problems.Where(p => categories.Contains(p.Category)).Select(p => $"{p.Category} at {p.T}: {p.Message}");

    /// <summary>Applies every event of a batch envelope.</summary>
    public void ApplyBatch(string batchJson)
    {
        foreach (var e in JsonNode.Parse(batchJson)!["events"]!.AsArray()) Apply(e!.AsObject());
    }

    public void Apply(JsonObject e)
    {
        var t = (double)e["t"]!;
        if (t < _lastT) Problem("order", $"t went backwards: {t} after {_lastT}");
        _lastT = t;
        LandUntil(t);
        _inFlight.RemoveAll(f => f.End < t);

        switch ((string?)e["type"])
        {
            case null: Traverse(e, t); break;
            case "node.add": AddNode((string)e["node"]!["id"]!, t); break;
            case "edge.add": AddEdge(e["edge"]!.AsObject(), t); break;
            case "node.remove": RemoveNode((string)e["id"]!, t); break;
            case "node.update": RequireNode((string)e["id"]!, t, "node.update"); break;
            case "primitive.op" when (string?)e["op"] == "clear": _queues[(string)e["id"]!].Clear(); break;
            case "sim.checkpoint": Checkpoint(e["depths"]!.AsObject(), t); break;
        }
    }

    private void Traverse(JsonObject e, double t)
    {
        Traversals++;
        var (from, to, kind) = ((string)e["from"]!, (string)e["to"]!, (string)e["kind"]!);
        var payload = (string)e["payload"]!;
        var landing = Snap(t + (double)e["duration"]!);

        // systemviz finds the edge from→to; a reply with no such edge travels back along to→from.
        var id = $"{from}->{to}";
        if (kind == "reply")
        {
            id = $"{to}->{from}";
            if (!_edges.TryGetValue(id, out var back) || back.Kind is not ("call" or "write"))
            {
                Problem("route", $"reply {from}->{to} at {t} has no call/write edge to travel back on");
                return;
            }
        }
        else if (!_edges.TryGetValue(id, out var edge) || edge.Kind != kind)
        {
            Problem("route", $"{kind} {from}->{to} at {t} has no {kind} edge");
            return;
        }
        _inFlight.Add((id, landing));

        if (kind is "publish" or "enqueue" or "move" && _queues.ContainsKey(to))
            _landings.Enqueue((to, payload, landing), (landing, _seq++));

        if (kind is "consume" or "move" && _queues.TryGetValue(from, out var queue))
        {
            if (kind == "move") Moves++;
            else Consumes++;
            if (queue.First is not { } head)
            {
                Problem("empty", $"consume of {payload} from empty {from} at {t}");
                return;
            }
            if (head.Value.Payload != payload) Problem("fifo", $"{from} head is {head.Value.Payload} but {payload} was consumed at {t}");
            if (Snap(head.Value.LandedAt + _slack) > t) Problem("slack", $"{payload} landed in {from} at {head.Value.LandedAt}, consumed at {t}");
            queue.RemoveFirst();
        }
    }

    private void LandUntil(double t)
    {
        while (_landings.TryPeek(out var landing, out _) && landing.At <= t)
        {
            _landings.Dequeue();
            var queue = _queues[landing.Queue];
            queue.AddLast((landing.Payload, landing.At));
            MaxDepth = Math.Max(MaxDepth, queue.Count);
        }
    }

    private void AddNode(string id, double t)
    {
        if (!_everAdded.Add(id)) Problem("ids", $"node id {id} reused at {t}");
        _nodes.Add(id);
    }

    private void AddEdge(JsonObject edge, double t)
    {
        var (id, from, to) = ((string)edge["id"]!, (string)edge["from"]!, (string)edge["to"]!);
        if (id != $"{from}->{to}") Problem("ids", $"edge id {id} is not {from}->{to}");
        if (!_edges.TryAdd(id, (from, to, (string)edge["kind"]!))) Problem("ids", $"edge {id} added twice at {t}");
        RequireNode(from, t, $"edge {id}");
        RequireNode(to, t, $"edge {id}");
    }

    private void RemoveNode(string id, double t)
    {
        RequireNode(id, t, "node.remove");
        _nodes.Remove(id);
        var incident = _edges.Where(e => e.Value.From == id || e.Value.To == id).Select(e => e.Key).ToHashSet();
        foreach (var flight in _inFlight.Where(f => incident.Contains(f.Edge)))
            Problem("lifetime", $"{id} removed at {t} while a particle on {flight.Edge} lands at {flight.End}");
        foreach (var edge in incident) _edges.Remove(edge);
    }

    private void RequireNode(string id, double t, string what)
    {
        if (!_nodes.Contains(id)) Problem("route", $"{what} at {t}: no node {id}");
    }

    private void Checkpoint(JsonObject depths, double t)
    {
        Checkpoints++;
        foreach (var (queue, node) in depths)
        {
            var (shown, depth) = (_queues[queue].Count, (int)node!);
            if (shown != depth) Problem("checkpoint", $"{queue} at {t}: screen has {shown}, checkpoint says {depth}");
        }
    }

    private void Problem(string category, string message) => Problems.Add((category, _lastT, message));

    // Wire times are on a 0.1 ms grid; t + duration is snapped back onto it.
    private static double Snap(double ms) => Math.Round(ms * 10) / 10;
}
