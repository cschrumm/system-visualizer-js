namespace AdvancedSample.Simulation;

/// <summary>A committed row of <c>dbo.Ledger</c>.</summary>
/// <param name="Id">IDENTITY value, from 1.</param>
/// <param name="AmountUsd">Converted amount (null if no stage converted it).</param>
/// <param name="RiskScore">Fraud score 0–100 (null if no stage screened it).</param>
/// <param name="Decision">Fraud decision (null if no stage screened it).</param>
/// <param name="CommittedAt">Sim time the writer received the commit acknowledgement.</param>
public sealed record LedgerRow(
    long Id,
    string TxnId,
    string Merchant,
    decimal Amount,
    string Currency,
    decimal? AmountUsd,
    int? RiskScore,
    RiskDecision? Decision,
    string Channel,
    double CommittedAt);

/// <summary>
/// The simulated <c>dbo.Ledger</c> table in PaymentsDb: an IDENTITY counter, running totals and the
/// latest rows. Approved, Review and Declined are all committed: they are business outcomes.
/// </summary>
internal sealed class SqlServerSink
{
    private const int LatestCount = 12;
    private readonly Queue<LedgerRow> _latest = new();

    public long Rows { get; private set; }

    public decimal TotalUsd { get; private set; }

    public long Approved { get; private set; }

    public long Review { get; private set; }

    public long Declined { get; private set; }

    /// <summary>The latest rows, newest first.</summary>
    public IReadOnlyList<LedgerRow> Latest => [.. _latest.Reverse()];

    /// <summary>Inserts the payment as the next row.</summary>
    public void Commit(PaymentMessage message, double committedAt)
    {
        var p = message.Payment;
        var row = new LedgerRow(++Rows, p.TxnId, p.Merchant, p.Amount, p.Currency, message.AmountUsd, message.RiskScore, message.Decision, p.Channel, committedAt);
        TotalUsd += message.AmountUsd ?? 0;
        switch (message.Decision)
        {
            case RiskDecision.Approved: Approved++; break;
            case RiskDecision.Review: Review++; break;
            case RiskDecision.Declined: Declined++; break;
        }
        _latest.Enqueue(row);
        if (_latest.Count > LatestCount) _latest.Dequeue();
    }
}
