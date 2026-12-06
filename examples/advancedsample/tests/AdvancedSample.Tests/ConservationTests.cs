namespace AdvancedSample.Tests;

public class ConservationTests
{
    [Fact]
    public void EveryPaymentIsAccountedForAfterEveryStep()
    {
        var sim = TestScene.Simulation();
        var steps = 0;
        var deepestDlq = 0;

        SimRunner.Run(sim, 600_000, 50, SimRunner.Script().Concat(SimRunner.Script(offset: 300_000)), (s, _) =>
        {
            var report = s.Conservation();
            Assert.True(report.Balanced, $"at {s.Now} ms: {report}");
            deepestDlq = Math.Max(deepestDlq, s.Snapshot().Totals.DlqDepth);
            steps++;
        });

        var final = sim.Conservation();
        var totals = sim.Snapshot().Totals;
        Assert.Equal(12_000, steps);
        Assert.True(final.Written > 2000, $"written {final.Written}");
        Assert.True(final.Purged > 0 && totals.Replayed > 0 && deepestDlq > 10, $"purged {final.Purged}, replayed {totals.Replayed}, deepest DLQ {deepestDlq}");
        Assert.Equal(totals.Received, totals.InPipeline + totals.DlqDepth + totals.DlqInTransit + totals.Written + totals.Purged);
    }
}
