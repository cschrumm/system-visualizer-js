using AdvancedSample.Simulation;
using Microsoft.Extensions.Configuration;

namespace AdvancedSample.Tests;

public class SceneTopologyTests
{
    [Fact]
    public void XPipelineResolvesAgainstTheScene()
    {
        var scene = TestScene.Load();
        var topology = scene.Topology;

        Assert.Equal(["authorize", "fx", "fraud", "ledger"], topology.Stages.Select(s => s.Id));
        Assert.Equal(["authorizer", "fx", "screener", "ledger"], topology.Stages.Select(s => s.Prefix));
        Assert.Equal(["pool-authorize", "pool-fx", "pool-fraud", "pool-ledger"], topology.Stages.Select(s => s.Pool));
        Assert.Equal(["Card Network API", "FX Rates API", "Risk Scoring API", "SQL Server · PaymentsDb"], topology.Stages.Select(s => s.DependencyLabel));
        Assert.All(topology.Stages, s => Assert.Equal("ground", s.Layer));
        Assert.Equal(["payments.received", "payments.authorized", "payments.converted", "payments.screened", "payments.dlq"], topology.Queues);

        var ledger = topology.Stages[^1];
        Assert.Null(ledger.Output);
        Assert.Equal(("write", "in", "ledger"), (ledger.DependencyKind, ledger.DependencyPort, ledger.DlqPort));

        Assert.Equal(new FeedTopology("feed", "payments.received", "out", "in"), topology.Feed);
        Assert.Equal(new DlqTopology("payments.dlq", "dlq-replayer", "payments.received", "replay", "out"), topology.Dlq);
        Assert.Equal(new QueuePorts("in", "out"), topology.QueuePorts);

        var instance = topology.Instance;
        Assert.Equal(("service", 112.0, 44.0, 14.0), (instance.Kind, instance.Width, instance.Height, instance.Depth));
        Assert.Equal(("in", "out", "dlq"), (instance.InPort, instance.OutPort, instance.DlqPort));
        Assert.Equal(new InstancePort("out", "right", 0.95), instance.Ports[1]);
        Assert.Equal(new InstanceColors("#334155", "#94a3b8", "#b45309"), instance.Colors);

        Assert.Null(scene.Base["x-pipeline"]);
        Assert.NotNull(scene.Base["advanced"]);
    }

    [Fact]
    public void BadReferencesAreReportedTogether()
    {
        var json = TestScene.Edited(root =>
        {
            var x = root["x-pipeline"]!;
            x["stages"]![1]!["pool"] = "pool-missing";
            x["stages"]![2]!["dependency"] = "risk-api-v2";
            x["stages"]![3]!["dlqPort"] = "nowhere";
            x["feed"]!["toPort"] = "side";
            x["dlq"]!["replayer"] = "replayer-x";
            x["instance"]!["ports"]!.AsArray().RemoveAt(2);
            root["groups"]![0]!["layer"] = "basement";
        });

        var error = Assert.Throws<InvalidOperationException>(() => PipelineScene.Parse(json));

        Assert.Contains("stages[1].pool 'pool-missing' is not a group", error.Message);
        Assert.Contains("stages[2].dependency 'risk-api-v2' is not a node", error.Message);
        Assert.Contains("stages[3].dlqPort 'nowhere' is not a port of 'payments.dlq'", error.Message);
        Assert.Contains("feed.toPort 'side' is not a port of 'payments.received'", error.Message);
        Assert.Contains("dlq.replayer 'replayer-x' is not a node", error.Message);
        Assert.Contains("the scene has no edge 'payments.dlq->replayer-x'", error.Message);
        Assert.Contains("instance.ports has no port 'dlq'", error.Message);
        Assert.Contains("stages[0].pool 'pool-authorize' has no layer from 'layers' (got 'basement')", error.Message);
    }

    [Fact]
    public void BrokenWiringIsRejected()
    {
        var chain = TestScene.Edited(root => root["x-pipeline"]!["stages"]![2]!["input"] = "payments.received");
        Assert.Contains("must be the previous stage's output", Assert.Throws<InvalidOperationException>(() => PipelineScene.Parse(chain)).Message);

        var missing = TestScene.Edited(root => root.Remove("x-pipeline"));
        Assert.Contains("x-pipeline: missing", Assert.Throws<InvalidOperationException>(() => PipelineScene.Parse(missing)).Message);

        Assert.Throws<InvalidOperationException>(() => PipelineScene.Parse("{ not json"));
    }

    [Fact]
    public void OptionsThatDoNotFitTheSceneAreRejected()
    {
        var error = Assert.Throws<InvalidOperationException>(() => TestScene.Simulation(configure: o =>
        {
            o.Stages["settle"] = new StageOptions();
            o.Chaos["dns"] = new ChaosPresetOptions { Label = "DNS", Dependency = "dns-api" };
        }));
        Assert.Contains("Stages:settle is not a stage", error.Message);
        Assert.Contains("Chaos:dns:Dependency 'dns-api' is not a stage dependency", error.Message);
    }

    [Fact]
    public void OptionsBindFromTheSimulationSectionOverTheDefaults()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Simulation:Seed"] = "11",
            ["Simulation:Feed:BaseRate"] = "4.5",
            ["Simulation:Timing:Consume:MaxMs"] = "500",
            ["Simulation:Stages:ledger:MaxInstances"] = "4",
            ["Simulation:Chaos:risk-outage:LatencyFactor"] = "3",
        }).Build();

        var options = configuration.GetSection("Simulation").Get<SimulationOptions>()!;

        Assert.Equal(11, options.Seed);
        Assert.Equal(4.5, options.Feed.BaseRate);
        Assert.Equal((340, 500), (options.Timing.Consume.MinMs, options.Timing.Consume.MaxMs));
        Assert.Equal((4, 60), (options.Stages["ledger"].MaxInstances, options.Stages["ledger"].ProcessingMedianMs));
        Assert.Equal(StageEffect.ScoreRisk, options.Stages["fraud"].Effect);
        Assert.Equal((3, 0.45), (options.Chaos["risk-outage"].LatencyFactor, options.Chaos["risk-outage"].TransientRate));
        Assert.Empty(options.Validate(TestScene.Load().Topology));
    }
}
