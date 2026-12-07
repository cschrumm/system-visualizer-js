using System.Text.Json;
using System.Text.Json.Nodes;

namespace AdvancedSample.Simulation;

/// <summary>
/// The parsed <c>pipeline.json</c>: the static systemviz scene and the pipeline wiring declared
/// in its <c>x-pipeline</c> block. <see cref="Parse"/> checks that every id in the wiring names a
/// node, group, port, layer or edge of the scene and reports all problems at once.
/// </summary>
public sealed class PipelineScene
{
    private PipelineScene(JsonObject @base, PipelineTopology topology)
    {
        Base = @base;
        Topology = topology;
    }

    /// <summary>The scene without <c>x-pipeline</c>. Treat it as read-only; composing clones it.</summary>
    public JsonObject Base { get; }

    /// <summary>The wiring the simulation runs on.</summary>
    public PipelineTopology Topology { get; }

    /// <summary>Parses and validates a scene.</summary>
    /// <exception cref="InvalidOperationException">The JSON is malformed or the wiring has bad references; the message lists every problem.</exception>
    public static PipelineScene Parse(string json)
    {
        JsonObject root;
        try
        {
            root = JsonNode.Parse(json) as JsonObject ?? throw new InvalidOperationException("The pipeline scene must be a JSON object.");
        }
        catch (JsonException ex)
        {
            throw new InvalidOperationException($"The pipeline scene is not valid JSON: {ex.Message}", ex);
        }

        var reader = new TopologyReader(root);
        var topology = reader.Read();
        if (topology is null || reader.Errors.Count > 0)
            throw new InvalidOperationException(
                $"The pipeline scene has {reader.Errors.Count} problem(s) in x-pipeline:{Environment.NewLine}"
                + string.Join(Environment.NewLine, reader.Errors.Select(e => "  - " + e)));

        var @base = (JsonObject)root.DeepClone();
        @base.Remove("x-pipeline");
        return new PipelineScene(@base, topology);
    }

    /// <summary>Reads x-pipeline against an index of the scene, collecting every problem.</summary>
    private sealed class TopologyReader
    {
        private readonly JsonObject _root;
        private readonly Dictionary<string, (string Kind, string Label, HashSet<string> Ports)> _nodes = [];
        private readonly Dictionary<string, string?> _groups = [];
        private readonly HashSet<string> _layers = [];
        private readonly Dictionary<string, string> _edges = [];

        public TopologyReader(JsonObject root)
        {
            _root = root;
            foreach (var node in Objects(root["nodes"]))
            {
                var ports = (node["ports"] as JsonArray ?? []).Select(PortId).OfType<string>().ToHashSet();
                if (Text(node["id"]) is { } id) _nodes[id] = (Text(node["kind"]) ?? "", Text(node["label"]) ?? id, ports);
            }
            foreach (var group in Objects(root["groups"]))
                if (Text(group["id"]) is { } id) _groups[id] = Text(group["layer"]);
            foreach (var layer in Objects(root["layers"]))
                if (Text(layer["id"]) is { } id) _layers.Add(id);
            foreach (var edge in Objects(root["edges"]))
                _edges[$"{Text(edge["from"])}->{Text(edge["to"])}"] = Text(edge["kind"]) ?? "call";
        }

        public List<string> Errors { get; } = [];

        public PipelineTopology? Read()
        {
            if (_root["x-pipeline"] is not JsonObject x)
            {
                Errors.Add("x-pipeline: missing (an object describing the wiring is required).");
                return null;
            }

            var ports = Section(x, "queuePorts");
            var queuePorts = new QueuePorts(Required(ports, "queuePorts", "in"), Required(ports, "queuePorts", "out"));
            var feed = ReadFeed(Section(x, "feed"), queuePorts);
            var dlq = ReadDlq(Section(x, "dlq"));
            var stages = ReadStages(x, queuePorts, dlq);
            var instance = ReadInstance(Section(x, "instance"), queuePorts);

            if (stages.Count > 0 && feed.Queue != stages[0].Input)
                Errors.Add($"feed.queue '{feed.Queue}' must be the first stage's input '{stages[0].Input}'.");
            return new PipelineTopology(feed, stages, dlq, queuePorts, instance);
        }

        private FeedTopology ReadFeed(JsonObject o, QueuePorts queuePorts)
        {
            var feed = new FeedTopology(Required(o, "feed", "node"), Required(o, "feed", "queue"), Required(o, "feed", "fromPort"), Required(o, "feed", "toPort"));
            CheckPort(feed.Node, feed.FromPort, "feed.fromPort");
            CheckQueue(feed.Queue, "feed.queue", queuePorts.In);
            CheckPort(feed.Queue, feed.ToPort, "feed.toPort");
            CheckEdge(feed.Node, feed.Queue, "feed");
            return feed;
        }

        private DlqTopology ReadDlq(JsonObject o) =>
            new(Required(o, "dlq", "inPort"), Required(o, "dlq", "redrivePort"), Required(o, "dlq", "queuePort"));

        private List<StageTopology> ReadStages(JsonObject x, QueuePorts queuePorts, DlqTopology dlq)
        {
            var stages = new List<StageTopology>();
            var list = Objects(x["stages"]).ToList();
            if (list.Count == 0) Errors.Add("stages: at least one stage is required.");
            for (var i = 0; i < list.Count; i++)
            {
                var path = $"stages[{i}]";
                var s = list[i];
                var pool = Required(s, path, "pool");
                var dependency = Required(s, path, "dependency");
                var stage = new StageTopology(
                    Id: Required(s, path, "id"),
                    Label: Required(s, path, "label"),
                    App: Required(s, path, "app"),
                    Prefix: Required(s, path, "prefix"),
                    Pool: pool,
                    Layer: _groups.GetValueOrDefault(pool) ?? "",
                    Input: Required(s, path, "input"),
                    Output: Text(s["output"]),
                    Dependency: dependency,
                    DependencyLabel: _nodes.TryGetValue(dependency, out var dep) ? dep.Label : dependency,
                    DependencyKind: Required(s, path, "dependencyKind"),
                    DependencyPort: Text(s["dependencyPort"]),
                    Dlq: Required(s, path, "dlq"));

                if (stages.Any(o => o.Id == stage.Id)) Errors.Add($"{path}.id '{stage.Id}' is not unique.");
                if (stages.Any(o => o.Prefix == stage.Prefix)) Errors.Add($"{path}.prefix '{stage.Prefix}' is not unique.");
                if (pool.Length > 0 && !_groups.ContainsKey(pool)) Errors.Add($"{path}.pool '{pool}' is not a group.");
                else if (pool.Length > 0 && !_layers.Contains(stage.Layer)) Errors.Add($"{path}.pool '{pool}' has no layer from 'layers' (got '{stage.Layer}').");
                CheckQueue(stage.Input, $"{path}.input", queuePorts.Out);
                if (stage.Output is not null) CheckQueue(stage.Output, $"{path}.output", queuePorts.In);
                var last = i == list.Count - 1;
                if (!last && stage.Output is null) Errors.Add($"{path}.output is required: only the last stage commits to its dependency.");
                if (last && stage.Output is not null) Errors.Add($"{path}.output must be null: the last stage commits to its dependency.");
                if (i > 0 && stages[i - 1].Output != stage.Input) Errors.Add($"{path}.input '{stage.Input}' must be the previous stage's output '{stages[i - 1].Output}'.");
                CheckNode(dependency, $"{path}.dependency");
                if (stage.DependencyKind is not ("call" or "write")) Errors.Add($"{path}.dependencyKind must be 'call' or 'write' (got '{stage.DependencyKind}').");
                if (stage.DependencyPort is not null) CheckPort(dependency, stage.DependencyPort, $"{path}.dependencyPort");
                CheckDlq(stage, path, dlq, stages);
                stages.Add(stage);
            }
            // each queue has its own DLQ: a DLQ is never one of the queues the payments flow through
            foreach (var (stage, i) in stages.Select((s, i) => (s, i)))
                if (stages.Any(o => o.Input == stage.Dlq || o.Output == stage.Dlq))
                    Errors.Add($"stages[{i}].dlq '{stage.Dlq}' is a pipeline queue: give the stage's input its own dead-letter queue.");
            return stages;
        }

        /// <summary>The stage's DLQ: a queue of its own with the shared ports, and a <c>move</c> edge back into the stage's input.</summary>
        private void CheckDlq(StageTopology stage, string path, DlqTopology dlq, List<StageTopology> earlier)
        {
            if (earlier.FirstOrDefault(o => o.Dlq == stage.Dlq) is { } other)
                Errors.Add($"{path}.dlq '{stage.Dlq}' is already the DLQ of stage '{other.Id}': each queue needs its own.");
            CheckQueue(stage.Dlq, $"{path}.dlq", null);
            CheckPort(stage.Dlq, dlq.InPort, $"{path}.dlq (dlq.inPort)");
            CheckPort(stage.Dlq, dlq.RedrivePort, $"{path}.dlq (dlq.redrivePort)");
            CheckPort(stage.Input, dlq.QueuePort, $"{path}.input (dlq.queuePort)");
            CheckEdge(stage.Dlq, stage.Input, $"{path}.dlq", "move");
        }

        private InstanceTemplate ReadInstance(JsonObject o, QueuePorts queuePorts)
        {
            var ports = Objects(o["ports"]).Select(p => new InstancePort(Text(p["id"]) ?? "", Text(p["side"]) ?? "", Number(p["position"]) ?? 0.5)).ToList();
            var colors = Section(o, "colors", "instance.colors");
            var template = new InstanceTemplate(
                Kind: Required(o, "instance", "kind"),
                Width: Positive(o, "width"),
                Height: Positive(o, "height"),
                Depth: Positive(o, "depth"),
                Ports: ports,
                Colors: new InstanceColors(Required(colors, "instance.colors", "starting"), Required(colors, "instance.colors", "ready"), Required(colors, "instance.colors", "draining")),
                InPort: queuePorts.In,
                OutPort: queuePorts.Out,
                // The instance port that faces the DLQ; "dlq" unless x-pipeline names another.
                DlqPort: Text(o["dlqPort"]) ?? "dlq");
            if (ports.Any(p => p.Id.Length == 0 || p.Side.Length == 0)) Errors.Add("instance.ports entries need an id and a side.");
            foreach (var port in new[] { template.InPort, template.OutPort, template.DlqPort })
                if (port.Length > 0 && ports.All(p => p.Id != port)) Errors.Add($"instance.ports has no port '{port}'.");
            return template;
        }

        private JsonObject Section(JsonObject parent, string key, string? path = null)
        {
            if (parent[key] is JsonObject section) return section;
            Errors.Add($"{path ?? key}: missing.");
            return [];
        }

        private string Required(JsonObject o, string path, string key)
        {
            if (Text(o[key]) is { Length: > 0 } value) return value;
            Errors.Add($"{path}.{key} is required.");
            return "";
        }

        private double Positive(JsonObject o, string key)
        {
            if (Number(o[key]) is > 0 and var value) return value;
            Errors.Add($"instance.{key} must be a positive number.");
            return 0;
        }

        private bool CheckNode(string id, string path)
        {
            if (id.Length == 0) return false;
            if (_nodes.ContainsKey(id)) return true;
            Errors.Add($"{path} '{id}' is not a node.");
            return false;
        }

        private void CheckQueue(string id, string path, string? port)
        {
            if (!CheckNode(id, path)) return;
            if (_nodes[id].Kind != "queue") Errors.Add($"{path} '{id}' is a '{_nodes[id].Kind}', not a queue.");
            if (port is not null) CheckPort(id, port, $"{path} (queuePorts)");
        }

        private void CheckPort(string nodeId, string port, string path)
        {
            if (port.Length == 0 || !_nodes.TryGetValue(nodeId, out var node)) return;
            if (!node.Ports.Contains(port)) Errors.Add($"{path} '{port}' is not a port of '{nodeId}'.");
        }

        private void CheckEdge(string from, string to, string path, string? kind = null)
        {
            if (from.Length == 0 || to.Length == 0) return;
            if (!_edges.TryGetValue($"{from}->{to}", out var actual)) Errors.Add($"{path}: the scene has no edge '{from}->{to}'.");
            else if (kind is not null && actual != kind) Errors.Add($"{path}: the edge '{from}->{to}' must be a '{kind}' edge (got '{actual}').");
        }

        private static IEnumerable<JsonObject> Objects(JsonNode? node) => (node as JsonArray ?? []).OfType<JsonObject>();

        private static string? Text(JsonNode? node) => node is JsonValue v && v.TryGetValue(out string? s) ? s : null;

        private static double? Number(JsonNode? node) => node is JsonValue v && v.TryGetValue(out double d) ? d : null;

        // Ports are objects ({ "id": … }) or the load-time shorthand "id/side/position".
        private static string? PortId(JsonNode? port) => port switch
        {
            JsonObject o => Text(o["id"]),
            JsonValue v when v.TryGetValue(out string? s) => s.Split('/')[0],
            _ => null,
        };
    }
}
