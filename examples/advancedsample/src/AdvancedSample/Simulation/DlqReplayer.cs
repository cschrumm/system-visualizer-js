namespace AdvancedSample.Simulation;

/// <summary>
/// Moves dead letters back to the start of the pipeline on request. A replay takes the messages
/// that had landed in the DLQ when it was asked for, in FIFO order, at a fixed pace:
/// <c>consume dlq→replayer</c>, then <c>publish replayer→first queue</c>.
/// </summary>
internal sealed class DlqReplayer
{
    private readonly SimulationContext _ctx;
    private readonly DlqOptions _options;
    private readonly MessageQueue _dlq;
    private readonly MessageQueue _target;
    private readonly SimRandom _random;
    private bool _pumping;

    public DlqReplayer(SimulationContext ctx, MessageQueue dlq, MessageQueue target)
    {
        _ctx = ctx;
        _options = ctx.Options.Dlq;
        _dlq = dlq;
        _target = target;
        _random = ctx.Random("dlq-replayer");
    }

    /// <summary>Messages of the current replay not taken yet.</summary>
    public int Pending { get; private set; }

    /// <summary>Messages between the DLQ and the first queue.</summary>
    public int InFlight { get; private set; }

    /// <summary>Messages replayed so far.</summary>
    public long Replayed { get; private set; }

    /// <summary>Replays every message that has landed in the DLQ; returns how many.</summary>
    public int Replay()
    {
        Pending = _dlq.CountArrived(_ctx.Now);
        if (!_pumping && Pending > 0)
        {
            _pumping = true;
            Pump();
        }
        return Pending;
    }

    /// <summary>Forgets the rest of the current replay (the purge removed those messages).</summary>
    public void Cancel() => Pending = 0;

    private void Pump()
    {
        var now = _ctx.Now;
        if (Pending > 0 && _dlq.TryTake(now, out var message))
        {
            Pending--;
            Consume(message);
            _ctx.Scheduler.At(now + SimTime.Second / _options.ReplayPerSecond, Pump);
        }
        else if (Pending > 0 && _dlq.CountArrived(now) > 0 && _dlq.HeadConsumableAt is { } next)
        {
            // The head has landed but is still inside the delivery slack.
            _ctx.Scheduler.At(next, Pump);
        }
        else
        {
            Pending = 0;
            _pumping = false;
        }
    }

    private void Consume(PaymentMessage message)
    {
        var duration = _random.Duration(_options.Consume);
        _ctx.Traverse(_dlq.Id, _ctx.Topology.Dlq.Replayer, "consume", duration, message);
        InFlight++;
        _ctx.Scheduler.At(_ctx.Now + duration, () => Publish(message));
    }

    private void Publish(PaymentMessage message)
    {
        var now = _ctx.Now;
        var duration = _random.Duration(_options.Publish);
        message.EnteredAt = now;
        _ctx.Traverse(_ctx.Topology.Dlq.Replayer, _target.Id, "publish", duration, message);
        _target.Add(message, now + duration);
        InFlight--;
        Replayed++;
    }
}
