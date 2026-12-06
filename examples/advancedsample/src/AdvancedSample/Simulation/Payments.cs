using System.Globalization;

namespace AdvancedSample.Simulation;

/// <summary>A card payment from the feed. Every value is fictitious.</summary>
/// <param name="Seq">Feed sequence number, from 1.</param>
/// <param name="TxnId">Unique, increasing transaction id (<c>TX-100001</c>, …).</param>
/// <param name="Merchant">Merchant name made from word lists.</param>
/// <param name="Mcc">Merchant category code.</param>
/// <param name="Country">ISO country of the merchant.</param>
/// <param name="Currency">ISO currency of <paramref name="Amount"/>.</param>
/// <param name="Amount">Amount in <paramref name="Currency"/>.</param>
/// <param name="Channel">online, in-store, mobile or recurring.</param>
/// <param name="CardLast4">Last four digits of the card.</param>
/// <param name="Malformed">Whether the card data is corrupt (a poison message).</param>
/// <param name="CreatedAt">Sim time the feed published it.</param>
public sealed record Payment(
    long Seq,
    string TxnId,
    string Merchant,
    string Mcc,
    string Country,
    string Currency,
    decimal Amount,
    string Channel,
    string CardLast4,
    bool Malformed,
    double CreatedAt);

/// <summary>The fraud screen's verdict: a business outcome, not an error.</summary>
public enum RiskDecision
{
    /// <summary>Posted as is.</summary>
    Approved,

    /// <summary>Posted and flagged for an analyst.</summary>
    Review,

    /// <summary>Posted as declined.</summary>
    Declined,
}

/// <summary>A payment on its way through the pipeline, with what the stages learned about it.</summary>
internal sealed class PaymentMessage(Payment payment, string traceId, int size)
{
    public Payment Payment { get; } = payment;

    /// <summary>32 hex digits derived from the sequence number.</summary>
    public string TraceId { get; } = traceId;

    /// <summary>Message size in bytes (drives particle size).</summary>
    public int Size { get; } = size;

    /// <summary>When it last entered the pipeline: published by the feed or replayed from the DLQ.</summary>
    public double EnteredAt { get; set; } = payment.CreatedAt;

    public decimal? AmountUsd { get; set; }

    public int? RiskScore { get; set; }

    public RiskDecision? Decision { get; set; }
}

/// <summary>Makes fictitious payments: merchants from word lists, weighted currencies, log-normal amounts.</summary>
internal sealed class PaymentGenerator(int seed, double poisonRate, FxRates fx)
{
    private static readonly string[] Adjectives =
    [
        "Blue", "Golden", "Quiet", "Copper", "Silver", "Maple", "Harbor", "Juniper", "Cedar", "Lantern",
        "Velvet", "Amber", "Willow", "Granite", "Saffron", "Indigo", "Sunny", "Little", "Northern", "Riverside",
    ];

    private static readonly string[] Nouns =
    [
        "Fern", "Oak", "Fox", "Heron", "Pine", "Lark", "Otter", "Finch", "Birch", "Comet",
        "Pebble", "Thistle", "Wren", "Badger", "Kettle", "Anchor",
    ];

    private static readonly (string Business, string Mcc)[] Categories =
    [
        ("Coffee", "5814"), ("Bakery", "5462"), ("Books", "5942"), ("Cycles", "5940"), ("Market", "5411"),
        ("Pharmacy", "5912"), ("Hardware", "5251"), ("Florist", "5992"), ("Cinema", "7832"), ("Hotel", "7011"),
        ("Taxi", "4121"), ("Pet Supply", "5995"), ("Noodle Bar", "5812"), ("Outfitters", "5699"),
    ];

    private static readonly string[] Channels = ["online", "in-store", "mobile", "recurring"];
    private static readonly double[] ChannelWeights = [38, 32, 22, 8];
    private static readonly double[] CurrencyWeights = [.. Currencies.All.Select(c => c.Weight)];

    private readonly SimRandom _random = new(seed, "payments");
    private long _seq;

    /// <summary>The next payment, created at <paramref name="now"/>.</summary>
    public PaymentMessage Next(double now)
    {
        var seq = ++_seq;
        var category = _random.Pick(Categories);
        var merchant = $"{_random.Pick(Adjectives)} {_random.Pick(Nouns)} {category.Business}";
        var currency = Currencies.All[_random.PickWeighted(CurrencyWeights)];
        var country = _random.Pick(currency.Countries);
        var usd = Math.Clamp(_random.LogNormal(60, 0.9), 1, 4000);
        var amount = Math.Round((decimal)(usd / (fx.UsdPer(currency.Code) ?? 1)), currency.Decimals);
        var channel = Channels[_random.PickWeighted(ChannelWeights)];
        var last4 = _random.Next(10000).ToString("D4", CultureInfo.InvariantCulture);
        var malformed = _random.Chance(poisonRate);
        var size = 1400 + 18 * merchant.Length + _random.Next(320);

        var payment = new Payment(seq, $"TX-{100000 + seq}", merchant, category.Mcc, country, currency.Code, amount, channel, last4, malformed, now);
        return new PaymentMessage(payment, TraceId(seq), size);
    }

    private string TraceId(long seq)
    {
        var hi = SimRandom.Mix(((ulong)(uint)seed << 32) ^ (ulong)seq);
        var lo = SimRandom.Mix(hi ^ (ulong)seq);
        return $"{hi:x16}{lo:x16}";
    }
}

/// <summary>Scores a payment's fraud risk (0–100) and decides what to do with it.</summary>
internal static class RiskModel
{
    public static (int Score, RiskDecision Decision) Score(PaymentMessage message, SimRandom random)
    {
        var p = message.Payment;
        var usd = (double)(message.AmountUsd ?? p.Amount);
        var score = 18 + 14 * random.Normal()
            + 10 * Math.Log10(Math.Max(usd, 1) / 60)
            + p.Channel switch { "online" => 8, "mobile" => 5, "recurring" => -10, _ => 0 }
            + (p.Country == "US" ? 0 : 6);
        var rounded = (int)Math.Clamp(Math.Round(score), 0, 100);
        var decision = rounded >= 60 ? RiskDecision.Declined : rounded >= 45 ? RiskDecision.Review : RiskDecision.Approved;
        return (rounded, decision);
    }
}
