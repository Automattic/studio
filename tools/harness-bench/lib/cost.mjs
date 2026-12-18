// A run's model cost at list price (USD per 1M tokens, from the model's
// `prices` in bench.config.json), and the same cost as a count of plain input
// tokens ("cost-weighted tokens"). Raw totals are mostly cache reads, which are
// cheap, so cost-weighted tokens are the fairer token number to compare.
export function modelCost( prices, tokens ) {
	if ( ! prices || ! tokens ) return null;
	const usd =
		( ( tokens.input ?? 0 ) * prices.input +
			( tokens.cacheRead ?? 0 ) * ( prices.cacheRead ?? prices.input ) +
			( tokens.cacheWrite ?? 0 ) * ( prices.cacheWrite ?? prices.input ) +
			( tokens.output ?? 0 ) * prices.output ) /
		1e6;
	return {
		usd: Math.round( usd * 10000 ) / 10000,
		weightedTokens: Math.round( ( usd * 1e6 ) / prices.input ),
	};
}
