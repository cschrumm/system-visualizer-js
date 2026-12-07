namespace AdvancedSample.Simulation;

/// <summary>
/// Sends the dead letters of one DLQ back into the queue they failed from, on request (a "redrive to
/// source"). A replay takes the messages that had landed in the DLQ when it was asked for, oldest
/// first, at a fixed pace, each as one <c>move</c> hop from the DLQ to the queue: the DLQ loses its
/// head when the particle leaves, and the queue gets the message when it lands.
/// </summary>
internal sealed class DlqRedrive
{
    private readonly SimulationContext _ctx;
    private readonly DlqOptions _options;
    private readonly SimRandom _random;
    private bool _pumping;

    public DlqRedrive(SimulationContext ctx, MessageQueue dlq, MessageQueue target)
    {
        _ctx = ctx;
        _options = ctx.Options.Dlq;
        Dlq = dlq;
        Target = target;
        _random = ctx.Random($"redrive:{dlq.Id}");
    }

    /// <summary>The dead-letter queue.</summary>
    public MessageQueue Dlq { get; }

    /// <summary>The queue its messages go back to: the one they failed from.</summary>
    public MessageQueue Target { get; }

    /// <summary>Messages of the current replay not sent back yet.</summary>
    public int Pending { get; private set; }

    /// <summary>Messages sent back so far.</summary>
    public long Replayed { get; private set; }

    /// <summary>Replays every message that has landed in the DLQ; returns how many.</summary>
    public int Replay()
    {
        Pending = Dlq.CountArrived(_ctx.Now);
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
        if (Pending > 0 && Dlq.TryTake(now, out var message))
        {
            Pending--;
            Move(message);
            _ctx.Scheduler.At(now + SimTime.Second / _options.ReplayPerSecond, Pump);
        }
        else if (Pending > 0 && Dlq.CountArrived(now) > 0 && Dlq.HeadConsumableAt is { } next)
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

    /// <summary>One hop back: the message re-enters the pipeline at the queue it failed from.</summary>
    private void Move(PaymentMessage message)
    {
        var now = _ctx.Now;
        var duration = _random.Duration(_options.Redrive);
        message.EnteredAt = now;
        _ctx.Traverse(Dlq.Id, Target.Id, "move", duration, message);
        Target.Add(message, now + duration);
        Replayed++;
    }
}
