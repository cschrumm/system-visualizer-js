using System.Text.Json.Nodes;

namespace AdvancedSample.Simulation;

/// <summary>
/// Builds the full systemviz model for the current state: the base scene plus the live instances
/// (with their edges and lifecycle colours), the pool labels and every queue's items. Queue items
/// include in-transit messages, because a reset drops the particles that would have delivered them.
/// </summary>
internal static class SceneComposer
{
    public static JsonObject Compose(JsonObject baseScene, IEnumerable<Stage> stages, IEnumerable<MessageQueue> queues)
    {
        var scene = (JsonObject)baseScene.DeepClone();
        var nodes = (JsonArray)scene["nodes"]!;
        if (scene["edges"] is not JsonArray edges) scene["edges"] = edges = [];

        foreach (var stage in stages)
        {
            var pool = Find((JsonArray)scene["groups"]!, stage.Topology.Pool);
            pool["label"] = stage.PoolLabel;
            pool["children"] = new JsonArray([.. stage.Instances.Select(w => (JsonNode?)w.Id)]);
            foreach (var worker in stage.Instances)
            {
                nodes.Add(VizJson.ToNode(stage.NodeFor(worker)));
                foreach (var edge in stage.EdgesFor(worker)) edges.Add(VizJson.ToNode(edge));
            }
        }

        foreach (var queue in queues)
            Find(nodes, queue.Id)["items"] = new JsonArray([.. queue.TxnIds.Select(id => (JsonNode?)id)]);
        return scene;
    }

    private static JsonObject Find(JsonArray elements, string id) =>
        elements.OfType<JsonObject>().First(e => e["id"]?.GetValue<string>() == id);
}
