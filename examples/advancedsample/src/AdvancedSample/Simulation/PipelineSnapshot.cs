namespace AdvancedSample.Simulation;

/// <summary>An immutable picture of the simulation for the HUD.</summary>
/// <param name="Now">Sim time of the snapshot, ms.</param>
/// <param name="Totals">Pipeline-wide counters.</param>
/// <param name="Feed">The payment feed.</param>
/// <param name="Autopilot">The demo script.</param>
/// <param name="Chaos">Every chaos preset and whether it is on.</param>
/// <param name="Stages">One entry per stage, in flow order.</param>
/// <param name="Throughput">The last minute, per second: received, written, dead-lettered.</param>
/// <param name="Ledger">dbo.Ledger totals and latest rows.</param>
/// <param name="RecentPayments">The latest payments from the feed, newest first.</param>
/// <param name="Log">The activity log, oldest first.</param>
public sealed record PipelineSnapshot(
    double Now,
    PipelineTotals Totals,
    FeedSnapshot Feed,
    AutopilotSnapshot Autopilot,
    IReadOnlyList<ChaosSnapshot> Chaos,
    IReadOnlyList<StageSnapshot> Stages,
    ThroughputSeries Throughput,
    LedgerSnapshot Ledger,
    IReadOnlyList<Payment> RecentPayments,
    IReadOnlyList<EventLogEntry> Log);

/// <summary>
/// Pipeline-wide counters; the DLQ figures are summed over every stage's dead-letter queue.
/// Received = InPipeline + DlqDepth + DlqInTransit + Written + Purged.
/// </summary>
/// <param name="Received">Payments the feed published.</param>
/// <param name="ReceivedPerSecond">Feed throughput over the last 5 s.</param>
/// <param name="InPipeline">In stage queues (in transit included, replayed ones too) or held by instances.</param>
/// <param name="InTransit">Messages flying into any queue, the DLQs included.</param>
/// <param name="Written">Rows committed to the ledger.</param>
/// <param name="WrittenPerSecond">Ledger throughput over the last 5 s.</param>
/// <param name="DeadLettered">Messages ever sent to a DLQ (a replayed message can count again).</param>
/// <param name="DlqDepth">Dead letters that have landed, all DLQs (what the red columns show).</param>
/// <param name="DlqInTransit">Dead letters still flying to a DLQ.</param>
/// <param name="Replayed">Messages the DLQs have sent back to their queues.</param>
/// <param name="ReplayPending">Messages of the current replays not sent back yet.</param>
/// <param name="Purged">Dead letters removed by purges.</param>
/// <param name="EndToEndP50Ms">Median pipeline entry to ledger commit.</param>
/// <param name="EndToEndP95Ms">95th percentile pipeline entry to ledger commit.</param>
/// <param name="Instances">Worker instances alive, all pools.</param>
public sealed record PipelineTotals(
    long Received,
    double ReceivedPerSecond,
    long InPipeline,
    int InTransit,
    long Written,
    double WrittenPerSecond,
    long DeadLettered,
    int DlqDepth,
    int DlqInTransit,
    long Replayed,
    int ReplayPending,
    long Purged,
    double? EndToEndP50Ms,
    double? EndToEndP95Ms,
    int Instances);

/// <summary>The feed.</summary>
/// <param name="BaseRate">The slider value, payments per second.</param>
/// <param name="MaxRate">The slider's maximum.</param>
/// <param name="CurrentRate">The rate now, wave and surge included.</param>
/// <param name="SurgeRemainingSeconds">Seconds of surge left (0 when none is running).</param>
public sealed record FeedSnapshot(double BaseRate, double MaxRate, double CurrentRate, double SurgeRemainingSeconds);

/// <summary>The autopilot.</summary>
/// <param name="Enabled">Whether it is driving the demo.</param>
/// <param name="Phase">Name of the current (or, when off, the last) phase.</param>
/// <param name="Progress">0–1 through the phase.</param>
/// <param name="RemainingSeconds">Seconds left in the phase.</param>
public sealed record AutopilotSnapshot(bool Enabled, string Phase, double Progress, double RemainingSeconds);

/// <summary>A chaos preset.</summary>
public sealed record ChaosSnapshot(string Preset, string Label, string Dependency, bool Active);

/// <summary>One stage.</summary>
/// <param name="QueueDepth">Messages landed in the input queue (what the column shows).</param>
/// <param name="QueueInTransit">Messages flying into the input queue.</param>
/// <param name="Backlog">Depth plus in-transit: what the autoscaler sees.</param>
/// <param name="Threshold">Backlog at which the pool needs another instance (target × active).</param>
/// <param name="Active">Starting and ready instances.</param>
/// <param name="Desired">What the autoscaler asked for on the last tick.</param>
/// <param name="InPerSecond">Consumes per second over the last 5 s.</param>
/// <param name="OutPerSecond">Publishes (or commits) per second over the last 5 s.</param>
/// <param name="RetriesLastMinute">Retry loops over the last minute.</param>
/// <param name="ErrorsLastMinute">Failed attempts over the last minute.</param>
/// <param name="FailurePercent">Share of finished messages dead-lettered over the last minute.</param>
/// <param name="ProcessingP50Ms">Median consume-to-publish time.</param>
/// <param name="ProcessingP95Ms">95th percentile consume-to-publish time.</param>
/// <param name="Dlq">The dead-letter queue of the stage's input queue.</param>
/// <param name="DlqDepth">Dead letters landed in it (what its column shows).</param>
/// <param name="DlqInTransit">Dead letters flying to it.</param>
public sealed record StageSnapshot(
    string Id,
    string Label,
    string App,
    string Pool,
    string Input,
    string? Output,
    int QueueDepth,
    int QueueInTransit,
    int Backlog,
    double Threshold,
    int Active,
    int Desired,
    int Min,
    int Max,
    IReadOnlyList<InstanceSnapshot> Instances,
    double InPerSecond,
    double OutPerSecond,
    int RetriesLastMinute,
    int ErrorsLastMinute,
    double FailurePercent,
    double? ProcessingP50Ms,
    double? ProcessingP95Ms,
    DependencySnapshot Dependency,
    StageSeries Series,
    string Dlq,
    int DlqDepth,
    int DlqInTransit);

/// <summary>A worker instance.</summary>
public sealed record InstanceSnapshot(string Id, int Ordinal, InstanceState State);

/// <summary>The dependency a stage calls.</summary>
/// <param name="Kind">"call" or "write".</param>
/// <param name="Degraded">Whether a chaos preset is degrading it.</param>
/// <param name="LatencyP50Ms">Median call start to reply (or timeout).</param>
/// <param name="LatencyP95Ms">95th percentile call start to reply (or timeout).</param>
public sealed record DependencySnapshot(string Id, string Label, string Kind, bool Degraded, double? LatencyP50Ms, double? LatencyP95Ms);

/// <summary>A stage's last minute, per second, oldest first.</summary>
public sealed record StageSeries(IReadOnlyList<int> In, IReadOnlyList<int> Out, IReadOnlyList<int> Errors, IReadOnlyList<int> Retries);

/// <summary>The pipeline's last minute, per second, oldest first.</summary>
public sealed record ThroughputSeries(IReadOnlyList<int> Received, IReadOnlyList<int> Written, IReadOnlyList<int> DeadLettered);

/// <summary>dbo.Ledger.</summary>
/// <param name="Latest">The latest rows, newest first.</param>
public sealed record LedgerSnapshot(long Rows, decimal TotalUsd, long Approved, long Review, long Declined, IReadOnlyList<LedgerRow> Latest);

/// <summary>How much an activity-log entry matters.</summary>
public enum EventSeverity
{
    /// <summary>Scaling, phases, commands.</summary>
    Info,

    /// <summary>A failure that will be retried; a chaos preset switched on.</summary>
    Warning,

    /// <summary>A message went to the DLQ.</summary>
    Error,
}

/// <summary>An activity-log entry.</summary>
/// <param name="T">Sim time of the first occurrence.</param>
/// <param name="Count">Occurrences folded into this entry (exceptions only).</param>
/// <param name="Stage">Stage id, for exceptions.</param>
/// <param name="Error">Exception name, for exceptions.</param>
public sealed record EventLogEntry(double T, EventSeverity Severity, string Message, int Count, string? Stage, string? Error);

/// <summary>
/// The conservation invariant: every payment the feed produced is in exactly one place.
/// <c>Produced = Queued + InProcess + Written + Purged</c>.
/// </summary>
/// <param name="Produced">Payments the feed published (replays are not new).</param>
/// <param name="Queued">Messages in all queues, the DLQ and in-transit ones included.</param>
/// <param name="InProcess">Messages held by instances or by the replayer.</param>
/// <param name="Written">Rows committed to the ledger.</param>
/// <param name="Purged">Dead letters removed by purges.</param>
public sealed record ConservationReport(long Produced, long Queued, long InProcess, long Written, long Purged)
{
    /// <summary>Whether every produced payment is accounted for.</summary>
    public bool Balanced => Produced == Queued + InProcess + Written + Purged;
}
