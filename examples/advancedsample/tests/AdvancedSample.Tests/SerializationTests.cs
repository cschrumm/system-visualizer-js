using System.Text.Json.Nodes;
using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

public class SerializationTests
{
    private const string Trace = "4bf92f3577b34da6a3ce929d0e0e4736";

    private static readonly InstancePort[] Ports = [new("in", "left", 0.5), new("out", "right", 0.95), new("dlq", "left", 0.9)];

    [Fact]
    public void Traversal() => AssertJson(
        """{"t":61131.2,"from":"payments.converted","to":"screener-2","kind":"consume","status":"ok","duration":384.2,"size":1820,"payload":"TX-100742","traceId":"4bf92f3577b34da6a3ce929d0e0e4736"}""",
        new TraversalEvent(61131.2, "payments.converted", "screener-2", "consume", "ok", 384.2, 1820, "TX-100742", Trace));

    [Fact]
    public void FailedTraversalCarriesItsAttributes() => AssertJson(
        """{"t":70012.5,"from":"risk-api","to":"screener-2","kind":"reply","status":"error","duration":301.7,"size":640,"payload":"TX-100742","traceId":"4bf92f3577b34da6a3ce929d0e0e4736","attrs":{"stage":"fraud","error":"RiskApiTimeoutException","attempt":2}}""",
        new TraversalEvent(70012.5, "risk-api", "screener-2", "reply", "error", 301.7, 640, "TX-100742", Trace, new TraversalAttrs("fraud", "RiskApiTimeoutException", 2)));

    [Fact]
    public void TimesAndDurationsAreRoundedToTenthsOfAMillisecond() => AssertJson(
        """{"t":61131.2,"from":"a","to":"b","kind":"publish","status":"ok","duration":384.3,"size":1,"payload":"TX-1","traceId":"x"}""",
        new TraversalEvent(61131.16, "a", "b", "publish", "ok", 384.25, 1, "TX-1", "x"));

    [Fact]
    public void NodeAdd() => AssertJson(
        """{"t":2000,"type":"node.add","node":{"id":"screener-5","kind":"service","label":"screener-5","layer":"ground","parent":"pool-fraud","width":112,"height":44,"depth":14,"ports":[{"id":"in","side":"left","position":0.5},{"id":"out","side":"right","position":0.95},{"id":"dlq","side":"left","position":0.9}],"style":{"color":"#334155"}}}""",
        new NodeAddEvent(2000, new VizNode("screener-5", "service", "screener-5", "ground", "pool-fraud", 112, 44, 14, Ports, new VizStyle("#334155"))));

    [Fact]
    public void EdgeAdd()
    {
        AssertJson(
            """{"t":2000,"type":"edge.add","edge":{"id":"screener-5->payments.converted.dlq","from":"screener-5","to":"payments.converted.dlq","kind":"enqueue","fromPort":"dlq","toPort":"in"}}""",
            new EdgeAddEvent(2000, new VizEdge("screener-5->payments.converted.dlq", "screener-5", "payments.converted.dlq", "enqueue", "dlq", "in")));
        AssertJson(
            """{"t":2000,"type":"edge.add","edge":{"id":"screener-5->screener-5","from":"screener-5","to":"screener-5","kind":"retry"}}""",
            new EdgeAddEvent(2000, new VizEdge("screener-5->screener-5", "screener-5", "screener-5", "retry")));
    }

    [Fact]
    public void NodeUpdateAndRemove()
    {
        AssertJson(
            """{"t":4000,"type":"node.update","id":"screener-5","patch":{"style":{"color":"#94a3b8"},"longRunning":true}}""",
            new NodeUpdateEvent(4000, "screener-5", new NodePatch(new VizStyle("#94a3b8"), LongRunning: true)));
        AssertJson(
            """{"t":9000,"type":"node.update","id":"screener-5","patch":{"style":{"color":"#b45309"}}}""",
            new NodeUpdateEvent(9000, "screener-5", new NodePatch(new VizStyle("#b45309"))));
        AssertJson("""{"t":12000,"type":"node.remove","id":"screener-5"}""", new NodeRemoveEvent(12000, "screener-5"));
    }

    [Fact]
    public void GroupUpdateKeepsTheLabelReadable() => AssertJson(
        """{"t":9000,"type":"group.update","id":"pool-fraud","patch":{"label":"Fraud screeners · 4/8 +1 −1"}}""",
        new GroupUpdateEvent(9000, "pool-fraud", new GroupPatch("Fraud screeners · 4/8 +1 −1")));

    [Fact]
    public void Markers()
    {
        AssertJson(
            """{"t":5000,"type":"sim.checkpoint","depths":{"payments.received":14,"payments.received.dlq":17}}""",
            new CheckpointEvent(5000, new Dictionary<string, int> { ["payments.received"] = 14, ["payments.received.dlq"] = 17 }));
        AssertJson("""{"t":61234.5,"type":"sim.speed","speed":0.25,"paused":false}""", new SpeedEvent(61234.5, 0.25, false));
        AssertJson("""{"t":61234.5,"type":"primitive.op","id":"payments.converted.dlq","op":"clear"}""", new PrimitiveOpEvent(61234.5, "payments.converted.dlq", "clear"));
    }

    [Fact]
    public void BatchEnvelope() => Assert.Equal(
        """{"type":"batch","epoch":2,"now":61234.5,"events":[{"t":61131.2,"type":"node.remove","id":"fx-3"},{"t":61200,"type":"sim.speed","speed":1,"paused":true}]}""",
        VizJson.Batch(2, 61234.54, [new NodeRemoveEvent(61131.2, "fx-3"), new SpeedEvent(61200, 1, true)]));

    [Fact]
    public void ResetEnvelope() => Assert.Equal(
        """{"type":"reset","epoch":3,"t":61234.5,"speed":0.5,"paused":false,"model":{"title":"Payments pipeline","nodes":[{"id":"payments.received","items":["TX-100001"]}]}}""",
        VizJson.Reset(3, 61234.5, 0.5, false, JsonNode.Parse("""{"title":"Payments pipeline","nodes":[{"id":"payments.received","items":["TX-100001"]}]}""")!.AsObject()));

    [Fact]
    public void TheComposedSceneSerializesAsTheLibraryExpects()
    {
        var reset = VizJson.Reset(1, 0, 1, false, TestScene.Simulation().ComposeScene());
        var model = JsonNode.Parse(reset)!["model"]!;
        var instance = model["nodes"]!.AsArray().Single(n => (string)n!["id"]! == "screener-1")!;
        Assert.Equal("""{"id":"in","side":"left","position":0.5}""", instance["ports"]![0]!.ToJsonString());
        Assert.Equal("Fraud screeners · 1/8", (string)model["groups"]!.AsArray().Single(g => (string)g!["id"]! == "pool-fraud")!["label"]!);
        Assert.Contains("\"label\":\"Fraud screeners · 1/8\"", reset);
    }

    private static void AssertJson(string expected, VizEvent e) => Assert.Equal(expected, VizJson.Serialize(e));
}
