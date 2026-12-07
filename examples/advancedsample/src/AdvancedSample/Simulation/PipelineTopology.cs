namespace AdvancedSample.Simulation;

/// <summary>
/// The wiring of the payments pipeline, read from the scene's <c>x-pipeline</c> block: which node
/// feeds which queue, the stages with their pools, dependencies and dead-letter queues, the ports
/// every dead-letter queue uses and the template for runtime worker instances.
/// </summary>
public sealed record PipelineTopology(
    FeedTopology Feed,
    IReadOnlyList<StageTopology> Stages,
    DlqTopology Dlq,
    QueuePorts QueuePorts,
    InstanceTemplate Instance)
{
    /// <summary>Every queue in flow order: the stage inputs, the last output if any, then the stages' DLQs.</summary>
    public IReadOnlyList<string> Queues { get; } =
        Stages.Select(s => s.Input)
            .Concat(Stages.Select(s => s.Output).OfType<string>())
            .Concat(Stages.Select(s => s.Dlq))
            .Distinct()
            .ToArray();
}

/// <summary>The feed node and the queue it publishes to.</summary>
public sealed record FeedTopology(string Node, string Queue, string FromPort, string ToPort);

/// <summary>
/// One stage: a pool of instances named <c>{Prefix}-{n}</c> consuming <see cref="Input"/>, calling
/// (or writing to) <see cref="Dependency"/> and publishing to <see cref="Output"/>; the last stage has
/// no output and commits to its dependency. Messages it gives up on go to <see cref="Dlq"/>, the
/// dead-letter queue of its input, which moves them back into the input on a replay.
/// </summary>
public sealed record StageTopology(
    string Id,
    string Label,
    string App,
    string Prefix,
    string Pool,
    string Layer,
    string Input,
    string? Output,
    string Dependency,
    string DependencyLabel,
    string DependencyKind,
    string? DependencyPort,
    string Dlq);

/// <summary>
/// The ports every dead-letter queue uses: <see cref="InPort"/> takes the instances' error drops,
/// <see cref="RedrivePort"/> faces its queue, whose <see cref="QueuePort"/> takes the moved messages back.
/// </summary>
public sealed record DlqTopology(string InPort, string RedrivePort, string QueuePort);

/// <summary>Port ids every queue (and instance) uses for its way in and out.</summary>
public sealed record QueuePorts(string In, string Out);

/// <summary>What a runtime worker instance looks like and which of its ports face which way.</summary>
public sealed record InstanceTemplate(
    string Kind,
    double Width,
    double Height,
    double Depth,
    IReadOnlyList<InstancePort> Ports,
    InstanceColors Colors,
    string InPort,
    string OutPort,
    string DlqPort);

/// <summary>A port of a runtime instance (always an object: the string shorthand is expanded only at load).</summary>
public sealed record InstancePort(string Id, string Side, double Position);

/// <summary>Instance colours by lifecycle: dim while starting, lit when ready, amber while draining.</summary>
public sealed record InstanceColors(string Starting, string Ready, string Draining);
