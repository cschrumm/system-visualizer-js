using System.Text.Json.Nodes;
using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

public class LifecycleTests(ScriptedRun run)
{
    private static readonly AutoscalingOptions Scaling = new();

    [Fact]
    public void NewInstancesTakeNoWorkBeforeTheirWarmUpEnds()
    {
        var added = run.Events.OfType<NodeAddEvent>().ToDictionary(e => e.Node.Id, e => e.T);
        var ready = run.Events.OfType<NodeUpdateEvent>().Where(e => e.Patch.LongRunning == true).ToList();
        Assert.True(added.Count > 10, $"only {added.Count} instances added");
        Assert.All(ready, e => Assert.Equal(added[e.Id] + Scaling.WarmupMs, e.T));

        var consumes = run.Traversals.Where(e => e.Kind == "consume" && added.ContainsKey(e.To)).ToList();
        Assert.NotEmpty(consumes);
        Assert.All(consumes, c => Assert.True(c.T >= added[c.To] + Scaling.WarmupMs, $"{c.To} consumed {c.Payload} at {c.T}; added at {added[c.To]}"));
    }

    [Fact]
    public void InstancesLeaveOnlyAfterTheirLastParticleLanded()
    {
        var removed = run.Events.OfType<NodeRemoveEvent>().ToDictionary(e => e.Id, e => e.T);
        Assert.True(removed.Count > 5, $"only {removed.Count} instances removed");
        foreach (var hop in run.Traversals)
        {
            foreach (var id in new[] { hop.From, hop.To })
            {
                if (removed.TryGetValue(id, out var at))
                    Assert.True(SimTime.Round(hop.T + hop.Duration + Scaling.RemovalGraceMs) <= at,
                        $"{id} removed at {at}, but {hop.Kind} {hop.From}->{hop.To} lands at {hop.T + hop.Duration}");
            }
        }
    }

    [Fact]
    public void InstanceIdsAreNeverReused()
    {
        var ids = run.Events.OfType<NodeAddEvent>().Select(e => e.Node.Id).ToList();
        Assert.Equal(ids.Count, ids.Distinct().Count());
        foreach (var pool in ids.GroupBy(id => id[..id.LastIndexOf('-')]))
        {
            var ordinals = pool.Select(id => int.Parse(id[(id.LastIndexOf('-') + 1)..])).ToList();
            Assert.Equal(ordinals.Order(), ordinals);
            Assert.Equal(2, ordinals[0]);
        }
    }

    [Fact]
    public void TheInitialSceneHasEveryPoolAtItsMinimumAndReady()
    {
        var model = run.InitialModel;
        var nodes = model["nodes"]!.AsArray().OfType<JsonObject>().ToDictionary(n => (string)n["id"]!);
        var edges = model["edges"]!.AsArray().OfType<JsonObject>().ToDictionary(e => (string?)e["id"] ?? $"{e["from"]}->{e["to"]}");
        var groups = model["groups"]!.AsArray().OfType<JsonObject>().ToDictionary(g => (string)g["id"]!);

        Assert.Null(model["x-pipeline"]);
        foreach (var stage in TestScene.Load().Topology.Stages)
        {
            var id = $"{stage.Prefix}-1";
            var node = nodes[id];
            Assert.Equal((stage.Pool, true, "#94a3b8"), ((string)node["parent"]!, (bool)node["longRunning"]!, (string)node["style"]!["color"]!));
            Assert.All(node["ports"]!.AsArray(), port => Assert.IsType<JsonObject>(port));
            Assert.Equal($"{stage.Label} · 1/{(stage.Id == "ledger" ? 6 : 8)}", (string)groups[stage.Pool]["label"]!);
            Assert.Equal([id], groups[stage.Pool]["children"]!.AsArray().Select(c => (string)c!));

            Assert.Equal(("consume", "out", "in"), Edge(edges[$"{stage.Input}->{id}"]));
            Assert.Equal((stage.DependencyKind, null, stage.DependencyPort), Edge(edges[$"{id}->{stage.Dependency}"]));
            Assert.Equal(("enqueue", "dlq", stage.DlqPort), Edge(edges[$"{id}->payments.dlq"]));
            Assert.Equal(("retry", null, null), Edge(edges[$"{id}->{id}"]));
            if (stage.Output is { } output) Assert.Equal(("publish", "out", "in"), Edge(edges[$"{id}->{output}"]));
            else Assert.DoesNotContain(edges.Keys, e => e.StartsWith($"{id}->payments.", StringComparison.Ordinal) && !e.EndsWith(".dlq", StringComparison.Ordinal));
        }
        Assert.All(TestScene.Load().Topology.Queues, q => Assert.Empty(nodes[q]["items"]!.AsArray()));
    }

    private static (string Kind, string? FromPort, string? ToPort) Edge(JsonObject edge) =>
        ((string)edge["kind"]!, (string?)edge["fromPort"], (string?)edge["toPort"]);
}
