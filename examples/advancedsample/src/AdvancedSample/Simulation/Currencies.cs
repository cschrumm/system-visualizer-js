namespace AdvancedSample.Simulation;

/// <summary>A currency the feed can produce.</summary>
/// <param name="Code">ISO 4217 code.</param>
/// <param name="Weight">Relative share of payments.</param>
/// <param name="Decimals">Minor units.</param>
/// <param name="UsdPer">Fictitious base rate in USD per unit; null when the FX API has no rate.</param>
/// <param name="Countries">Merchant countries that charge in it.</param>
internal sealed record CurrencyInfo(string Code, double Weight, int Decimals, double? UsdPer, string[] Countries);

/// <summary>The currencies of the feed.</summary>
internal static class Currencies
{
    public static readonly CurrencyInfo[] All =
    [
        new("USD", 38, 2, 1.0, ["US"]),
        new("EUR", 22, 2, 1.085, ["DE", "FR", "NL", "ES", "IT", "IE"]),
        new("GBP", 10, 2, 1.27, ["GB"]),
        new("JPY", 6, 0, 0.0068, ["JP"]),
        new("CAD", 6, 2, 0.735, ["CA"]),
        new("AUD", 5, 2, 0.66, ["AU"]),
        new("BRL", 4, 2, 0.19, ["BR"]),
        new("INR", 4, 2, 0.012, ["IN"]),
        new("MXN", 4.5, 2, 0.058, ["MX"]),
        // ISO 4217 reserves XTS for testing: the FX API rejects it, so these payments dead-letter.
        new("XTS", 0.5, 2, null, ["ZZ"]),
    ];
}

/// <summary>Fictitious USD exchange rates drifting in a small mean-reverting random walk.</summary>
internal sealed class FxRates(int seed)
{
    private readonly SimRandom _random = new(seed, "fx-rates");
    private readonly double[] _drift = new double[Currencies.All.Length];

    /// <summary>USD per unit of <paramref name="currency"/> now, or null when there is no rate.</summary>
    public double? UsdPer(string currency)
    {
        var i = Array.FindIndex(Currencies.All, c => c.Code == currency);
        return i < 0 || Currencies.All[i].UsdPer is not { } rate ? null : rate * Math.Exp(_drift[i]);
    }

    /// <summary><paramref name="amount"/> in USD at the current rate, or null when there is no rate.</summary>
    public decimal? ToUsd(string currency, decimal amount) =>
        UsdPer(currency) is { } rate ? Math.Round(amount * (decimal)rate, 2) : null;

    /// <summary>One step of the walk (every sim second); USD stays at 1.</summary>
    public void Step()
    {
        for (var i = 0; i < _drift.Length; i++)
        {
            var shock = _random.Normal() * 0.0008;
            if (Currencies.All[i].Code != "USD") _drift[i] = 0.98 * _drift[i] + shock;
        }
    }
}
