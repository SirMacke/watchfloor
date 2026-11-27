# Crypto and P2P · 27 Nov 2026

- Both pages use the synthetic persona, reference prices and FX from `../src/base.js`.
- Crypto reconciles to 1,033,300 SEK. The exchange holds 30%, the BTC address 56% and the EVM wallet 14%.
- Coin quantities, cost bases, historical coin splits and movement details are synthetic. Expand BTC or ETH for custody balances.
- P2P reconciles to 91,300 SEK: 7,331 cash + 87,669 gross principal − 3,700 statement impairment.
- Platform liquidity includes only uninvested cash. Late and defaulted principal total 9,600 SEK. Maturity covers performing principal.
- The 2,300 SEK recovery from the July 2023 write-off is already in cash. The current 3,700 SEK impairment belongs to a different claim.
- November is open. Interest uses the persona’s monthly accrual rate and assumes monthly cash settlement.
- Run `node design/rev5/render-crypto-p2p.mjs` with the same Playwright and Chrome environment as `render.mjs`.
- Shared component candidate: a monthly column plot with single-series and stacked modes, month selection, and range controls.
