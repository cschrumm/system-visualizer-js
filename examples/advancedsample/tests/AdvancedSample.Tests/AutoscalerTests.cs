using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

public class AutoscalerTests
{
    private static readonly AutoscalingOptions Scaling = new();

    [Theory]
    [InlineData(0, 1, 8, 4, 1)]
    [InlineData(1, 1, 8, 4, 1)]
    [InlineData(4, 1, 8, 4, 1)]
    [InlineData(5, 1, 8, 4, 2)]
    [InlineData(16, 1, 8, 4, 4)]
    [InlineData(17, 1, 8, 4, 5)]
    [InlineData(32, 1, 8, 4, 8)]
    [InlineData(500, 1, 8, 4, 8)]
    [InlineData(30, 1, 6, 4, 6)]
    [InlineData(0, 2, 8, 4, 2)]
    [InlineData(9, 1, 8, 2.5, 4)]
    public void DesiredIsTheClampedCeilingOfBacklogOverTarget(int backlog, int min, int max, double target, int expected) =>
        Assert.Equal(expected, Autoscaler.Desired(backlog, new StageOptions { MinInstances = min, MaxInstances = max, TargetPerInstance = target }));

    [Fact]
    public void ScaleOutWaitsForTheCooldownAndAddsAtMostTwo()
    {
        var scaler = new Autoscaler(Scaling, new StageOptions());
        var active = 1;
        var scaleOuts = new List<(double At, int Added)>();
        for (var second = 1; second <= 30; second++)
        {
            var decision = scaler.Evaluate(second * 1000, backlog: 100, active, canDrain: true);
            Assert.False(decision.Drain);
            if (decision.ScaleOut == 0) continue;
            scaleOuts.Add((second * 1000, decision.ScaleOut));
            active += decision.ScaleOut;
        }

        Assert.Equal([(1000.0, 2), (6000.0, 2), (11000.0, 2), (16000.0, 1)], scaleOuts);
        Assert.Equal(8, active);
    }

    [Fact]
    public void ScaleInWaitsForTheWindowThenDrainsOneEveryFourSeconds()
    {
        var scaler = new Autoscaler(Scaling, new StageOptions());
        var active = 1;
        var drains = new List<double>();
        for (var second = 1; second <= 60; second++)
        {
            var backlog = second <= 10 ? 20 : 0;
            var decision = scaler.Evaluate(second * 1000, backlog, active, canDrain: true);
            active += decision.ScaleOut;
            if (!decision.Drain) continue;
            drains.Add(second * 1000);
            active--;
        }

        // Desired was 5 until 10 s: the 20 s window keeps the pool at 5 until 30 s.
        Assert.Equal([30000.0, 34000.0, 38000.0, 42000.0], drains);
        Assert.Equal(1, active);
    }

    [Fact]
    public void ThePoolStaysWithinItsBounds()
    {
        var stage = new StageOptions { MinInstances = 2, MaxInstances = 3 };
        var scaler = new Autoscaler(Scaling, stage);
        var random = new SimRandom(1, "bounds");
        var active = 2;
        for (var second = 1; second <= 600; second++)
        {
            var decision = scaler.Evaluate(second * 1000, random.Next(40), active, canDrain: true);
            active += decision.ScaleOut - (decision.Drain ? 1 : 0);
            Assert.InRange(active, stage.MinInstances, stage.MaxInstances);
        }
    }

    [Fact]
    public void PoolsInTheStreamFollowTheRules()
    {
        var topology = TestScene.Load().Topology;
        var stages = topology.Stages.ToDictionary(s => s.Pool);
        var options = new SimulationOptions();
        var sim = TestScene.Simulation();
        var poolOf = sim.ComposeScene()["nodes"]!.AsArray()
            .Where(n => n!["parent"] is not null)
            .ToDictionary(n => (string)n!["id"]!, n => (string)n!["parent"]!);
        var pools = stages.Keys.ToDictionary(p => p, _ => new PoolCount { Ready = 1 });
        var scaleOuts = new List<(string Pool, double T)>();
        var drains = new List<(string Pool, double T)>();

        foreach (var e in SimRunner.Run(sim, 300_000, 100, SimRunner.Script()))
        {
            switch (e)
            {
                case NodeAddEvent add:
                    poolOf[add.Node.Id] = add.Node.Parent;
                    pools[add.Node.Parent].Starting++;
                    scaleOuts.Add((add.Node.Parent, add.T));
                    break;
                case NodeUpdateEvent { Patch.LongRunning: true } ready:
                    pools[poolOf[ready.Id]].Starting--;
                    pools[poolOf[ready.Id]].Ready++;
                    break;
                case NodeUpdateEvent draining when draining.Patch.Style?.Color == topology.Instance.Colors.Draining:
                    pools[poolOf[draining.Id]].Ready--;
                    pools[poolOf[draining.Id]].Draining++;
                    drains.Add((poolOf[draining.Id], draining.T));
                    break;
                case NodeRemoveEvent remove:
                    pools[poolOf[remove.Id]].Draining--;
                    break;
                case GroupUpdateEvent group:
                    var pool = pools[group.Id];
                    var stage = options.StageFor(stages[group.Id].Id);
                    var active = pool.Starting + pool.Ready;
                    Assert.InRange(active, stage.MinInstances, stage.MaxInstances);
                    var label = $"{stages[group.Id].Label} · {active}/{stage.MaxInstances}"
                        + (pool.Starting > 0 ? $" +{pool.Starting}" : "")
                        + (pool.Draining > 0 ? $" −{pool.Draining}" : "");
                    Assert.Equal(label, group.Patch.Label);
                    break;
            }
        }

        foreach (var pool in stages.Keys)
        {
            var steps = scaleOuts.Where(a => a.Pool == pool).GroupBy(a => a.T).Select(g => (T: g.Key, Added: g.Count())).ToList();
            Assert.NotEmpty(steps);
            Assert.All(steps, step => Assert.InRange(step.Added, 1, 2));
            AssertSpaced(steps.Select(step => step.T), 5000, $"{pool} scale-outs");
            var poolDrains = drains.Where(d => d.Pool == pool).Select(d => d.T).ToList();
            Assert.NotEmpty(poolDrains);
            AssertSpaced(poolDrains, 4000, $"{pool} drains");
        }
    }

    private static void AssertSpaced(IEnumerable<double> times, double gap, string what)
    {
        var list = times.ToList();
        foreach (var (first, second) in list.Zip(list.Skip(1)))
            Assert.True(second - first >= gap, $"{what} at {first} and {second} are closer than {gap} ms");
    }

    private sealed class PoolCount
    {
        public int Starting { get; set; }
        public int Ready { get; set; }
        public int Draining { get; set; }
    }
}
