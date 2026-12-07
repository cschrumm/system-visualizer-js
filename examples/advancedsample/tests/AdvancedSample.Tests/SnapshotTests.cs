using AdvancedSample.Simulation;

namespace AdvancedSample.Tests;

public class SnapshotTests
{
    [Fact]
    public void TheSnapshotAddsUp()
    {
        var sim = TestScene.Simulation();
        SimRunner.Run(sim, 80_000, 100);

        var s = sim.Snapshot();

        Assert.Equal(80_000, s.Now);
        Assert.Equal(s.Totals.Received, s.Totals.InPipeline + s.Totals.DlqDepth + s.Totals.DlqInTransit + s.Totals.Written + s.Totals.Purged);
        Assert.Equal(s.Totals.Instances, s.Stages.Sum(stage => stage.Instances.Count));
        // every stage has its own DLQ; the totals add them up
        Assert.Equal(["payments.received.dlq", "payments.authorized.dlq", "payments.converted.dlq", "payments.screened.dlq"], s.Stages.Select(stage => stage.Dlq));
        Assert.Equal(s.Totals.DlqDepth, s.Stages.Sum(stage => stage.DlqDepth));
        Assert.Equal(s.Totals.DlqInTransit, s.Stages.Sum(stage => stage.DlqInTransit));
        Assert.Equal(["authorize", "fx", "fraud", "ledger"], s.Stages.Select(stage => stage.Id));
        Assert.All(s.Stages, stage =>
        {
            Assert.Equal(stage.Backlog, stage.QueueDepth + stage.QueueInTransit);
            Assert.Equal(4.0 * stage.Active, stage.Threshold);
            Assert.Equal(stage.Active, stage.Instances.Count(i => i.State != InstanceState.Draining));
            Assert.InRange(stage.Active, stage.Min, stage.Max);
            Assert.Equal(60, stage.Series.In.Count);
            Assert.True(stage.ProcessingP95Ms >= stage.ProcessingP50Ms);
        });
        Assert.All([s.Throughput.Received, s.Throughput.Written, s.Throughput.DeadLettered], series => Assert.Equal(60, series.Count));
        Assert.True(s.Totals.EndToEndP95Ms >= s.Totals.EndToEndP50Ms);
    }

    [Fact]
    public void TheOutageShowsInTheFraudStage()
    {
        var sim = TestScene.Simulation();
        SimRunner.Run(sim, 80_000, 100);

        var fraud = sim.Snapshot().Stages[2];

        Assert.Equal(("Risk Scoring API", "call", true), (fraud.Dependency.Label, fraud.Dependency.Kind, fraud.Dependency.Degraded));
        Assert.Contains(fraud.Instances, i => i.State == InstanceState.Retrying);
        Assert.True(fraud.RetriesLastMinute > 10 && fraud.ErrorsLastMinute >= fraud.RetriesLastMinute);
        Assert.True(fraud.Dependency.LatencyP95Ms > 1000, $"p95 {fraud.Dependency.LatencyP95Ms} ms");
    }

    [Fact]
    public void FeedLedgerAndLogKeepTheirLatestEntries()
    {
        var sim = TestScene.Simulation();
        SimRunner.Run(sim, 80_000, 100);

        var s = sim.Snapshot();

        Assert.Equal(8, s.RecentPayments.Count);
        Assert.Equal(s.RecentPayments.Select(p => p.Seq).OrderDescending(), s.RecentPayments.Select(p => p.Seq));
        Assert.All(s.RecentPayments, p => Assert.Matches(@"^TX-1\d{5}$", p.TxnId));

        Assert.Equal(12, s.Ledger.Latest.Count);
        Assert.Equal(s.Ledger.Latest.Select(r => r.Id).OrderDescending(), s.Ledger.Latest.Select(r => r.Id));
        Assert.Equal((s.Totals.Written, s.Totals.Written), (s.Ledger.Rows, s.Ledger.Approved + s.Ledger.Review + s.Ledger.Declined));
        Assert.All(s.Ledger.Latest, r => Assert.True(r is { AmountUsd: > 0, RiskScore: >= 0 and <= 100, Decision: not null }, r.ToString()));

        Assert.Contains(s.Log, e => e is { Error: "RiskApiTimeoutException", Severity: EventSeverity.Warning, Count: > 1 });
        Assert.Contains(s.Log, e => e.Message.StartsWith("Authorizers scaled out", StringComparison.Ordinal));
        Assert.Contains(s.Log, e => e.Message == "Autopilot: Risk API outage");
    }
}
