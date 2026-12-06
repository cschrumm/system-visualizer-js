namespace AdvancedSample.Simulation;

/// <summary>What the autoscaler wants on one tick.</summary>
/// <param name="Desired">Instances the backlog calls for.</param>
/// <param name="ScaleOut">Instances to add now.</param>
/// <param name="Drain">Whether to drain one instance now.</param>
internal readonly record struct ScaleDecision(int Desired, int ScaleOut, bool Drain);

/// <summary>
/// Target-tracking autoscaler for one pool, evaluated on the 1 s tick:
/// <c>desired = clamp(ceil(backlog / target), min, max)</c>. It scales out when desired exceeds the
/// active count and the cooldown has passed, adding at most <see cref="AutoscalingOptions.MaxScaleOutStep"/>
/// at a time. It scales in only when the highest desired count of the stabilization window is below
/// the active count, one drain per interval, never below the minimum.
/// </summary>
internal sealed class Autoscaler(AutoscalingOptions options, StageOptions stage)
{
    private readonly Queue<(double At, int Desired)> _window = new();
    private double _lastScaleOut = double.NegativeInfinity;
    private double _lastDrain = double.NegativeInfinity;

    /// <summary>Instances needed for <paramref name="backlog"/> messages.</summary>
    public static int Desired(int backlog, StageOptions stage) =>
        Math.Clamp((int)Math.Ceiling(backlog / stage.TargetPerInstance), stage.MinInstances, stage.MaxInstances);

    /// <summary>
    /// Decides for the tick at <paramref name="now"/>. <paramref name="active"/> counts starting and
    /// ready instances; <paramref name="canDrain"/> says whether a ready instance could be drained.
    /// </summary>
    public ScaleDecision Evaluate(double now, int backlog, int active, bool canDrain)
    {
        var desired = Desired(backlog, stage);
        _window.Enqueue((now, desired));
        while (_window.Peek().At <= now - options.ScaleInWindowMs) _window.Dequeue();

        if (desired > active)
        {
            var add = Math.Min(Math.Min(desired - active, options.MaxScaleOutStep), stage.MaxInstances - active);
            if (add <= 0 || now - _lastScaleOut < options.ScaleOutCooldownMs) return new(desired, 0, false);
            _lastScaleOut = now;
            return new(desired, add, false);
        }

        var recommendation = _window.Max(s => s.Desired);
        if (recommendation < active && active > stage.MinInstances && canDrain && now - _lastDrain >= options.ScaleInIntervalMs)
        {
            _lastDrain = now;
            return new(desired, 0, true);
        }
        return new(desired, 0, false);
    }
}
