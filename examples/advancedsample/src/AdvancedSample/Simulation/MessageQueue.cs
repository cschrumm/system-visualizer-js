using System.Diagnostics.CodeAnalysis;

namespace AdvancedSample.Simulation;

/// <summary>A queued message and the sim time its publish particle lands.</summary>
internal readonly record struct QueuedMessage(PaymentMessage Message, double ArrivesAt);

/// <summary>
/// A FIFO queue ordered by arrival time. A message joins when its publish particle starts (so the
/// autoscaler sees the backlog at once), shows on screen from <c>ArrivesAt</c> and becomes
/// consumable only at <c>ArrivesAt + slack</c>: on the page the enqueue (particle lands) therefore
/// always comes before the consume (next particle starts) that dequeues it.
/// </summary>
internal sealed class MessageQueue(string id, Scheduler scheduler, double deliverySlack)
{
    private readonly List<QueuedMessage> _items = [];

    /// <summary>The queue's node id.</summary>
    public string Id { get; } = id;

    /// <summary>Called when a message becomes consumable (the consumer then takes what it can).</summary>
    public Action? Consumable { get; set; }

    /// <summary>Backlog: arrived and in-transit messages.</summary>
    public int Count => _items.Count;

    /// <summary>When the head becomes consumable, if there is a head.</summary>
    public double? HeadConsumableAt => _items.Count > 0 ? ConsumableAt(_items[0]) : null;

    /// <summary>Transaction ids in queue order, in-transit messages included.</summary>
    public IEnumerable<string> TxnIds => _items.Select(m => m.Message.Payment.TxnId);

    /// <summary>Messages that have landed by <paramref name="t"/> (what the screen shows).</summary>
    public int CountArrived(double t)
    {
        var n = 0;
        while (n < _items.Count && _items[n].ArrivesAt <= t) n++;
        return n;
    }

    /// <summary>Messages still travelling towards the queue at <paramref name="t"/>.</summary>
    public int CountInTransit(double t) => Count - CountArrived(t);

    /// <summary>Adds a message whose particle lands at <paramref name="arrivesAt"/>; ties keep publish order.</summary>
    public void Add(PaymentMessage message, double arrivesAt)
    {
        var entry = new QueuedMessage(message, SimTime.Round(arrivesAt));
        var i = _items.Count;
        while (i > 0 && _items[i - 1].ArrivesAt > entry.ArrivesAt) i--;
        _items.Insert(i, entry);
        if (Consumable is { } notify) scheduler.At(ConsumableAt(entry), notify);
    }

    /// <summary>Takes the head if it is consumable at <paramref name="now"/>.</summary>
    public bool TryTake(double now, [NotNullWhen(true)] out PaymentMessage? message)
    {
        message = null;
        if (_items.Count == 0 || ConsumableAt(_items[0]) > now) return false;
        message = _items[0].Message;
        _items.RemoveAt(0);
        return true;
    }

    /// <summary>Removes every message that has landed by <paramref name="t"/>; returns how many.</summary>
    public int RemoveArrived(double t)
    {
        var n = CountArrived(t);
        _items.RemoveRange(0, n);
        return n;
    }

    private double ConsumableAt(QueuedMessage m) => SimTime.Round(m.ArrivesAt + deliverySlack);
}
