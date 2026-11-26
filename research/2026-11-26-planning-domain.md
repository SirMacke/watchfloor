# Watchfloor planning domain

Research as of 26 November 2026. A monthly review should answer **what changed my wealth?** A plan should answer **when could my accessible assets fund my spending?** Show total assets less liabilities, capital available to the plan, and estimated proceeds after sale costs and tax under a named scenario side by side. Each should open to the balances and assumptions behind it.

## 1. From a balance sheet to a plan

**Financial independence (FIRE).** Divide the annual spending gap funded by the portfolio, including expected withdrawal taxes, by an editable initial withdrawal rate. A synthetic SEK 240,000 annual gap implies SEK 6 million at 4%, or SEK 8 million at 3%. Bengen tested a roughly 4% initial withdrawal followed by inflation-adjusted cash amounts over 30-year historical US periods. Treat a “safe withdrawal rate” as a scenario assumption. Horizon, allocation, fees, local inflation and early losses all matter. For early retirement, model the bridge until pension income begins. Report the first feasible retirement month for which accessible assets cover every projected spending period through the chosen horizon. [Bengen's original study][bengen]

**Monthly baseline.** Start with reconciled balances. Apply asset-class returns to opening capital. Record income, spending, fees, taxes and dated events once. At month end, transfer the planned contribution from available cash into investments. A portfolio-only plan can take the net contribution directly. Convert an effective annual return to a monthly rate with (1 + annual rate)^(1/12) − 1. Specify when contributions rise with inflation. Display future nominal currency or today's purchasing power by dividing each future amount by cumulative inflation. For historical purchasing power, use a named CPI series and base month. [Statistics Sweden CPI][cpi]

**Goals and resilience.** Give each goal a date, target in today's money and earmarked assets. Show amount funded, monthly contribution required and first shortfall. Prevent the same earmark from funding two goals. Define savings rate as (disposable income − consumption) / disposable income, with principal repayment counted as saving and interest as spending. Mark zero-income periods undefined. Cash runway is unrestricted cash divided by essential monthly outflows under an income-stop scenario, including unavoidable debt payments. Show the cash and spending inputs beside the result.

**Scenarios and uncertainty.** Clone one baseline and list the changed inputs beside each result. Useful first comparisons are earlier retirement, a delayed AB dividend and a year without earned income. For v2, backtest contiguous historical windows. For historical Monte Carlo, resample blocks of joint stock, bond, FX and inflation observations. A parametric alternative draws correlated asset returns from published assumptions. Use a long external series appropriate to the portfolio. Five years of personal balances cannot identify long-run risk. Compare scenarios on identical paths. Report the share of paths funding every goal, percentile balances, first shortfall and its size. Record horizon, data period, fees, rebalancing and random seed. [ProjectionLab simulation methods][pl]

| Product | What to take into Watchfloor |
|---|---|
| ProjectionLab | Milestones can trigger changes in cash flows. Use a pension start or retirement date in the baseline first. Historical trials follow in v2. [Milestones][milestones] · [Simulation methods][pl] |
| Boldin | Scenarios share baseline account information. Copy its side-by-side comparison so the effect of a changed assumption stays visible. [Scenario guidance][boldin] |
| Kubera | Manual asset values sit alongside connected accounts. Adopt that coverage first, then add dated growth, sale and transfer assumptions as in Fast Forward. [Asset entry][kubera] · [Fast Forward][fastforward] |
| Empower | Its dashboard links retirement savings progress to a savings planner. Replicate the drill-down from a goal to the balances funding it. [Dashboard overview][empower] |

## 2. What the historical balances can establish

**Monthly waterfall.** Reconcile opening to closing net worth through external net saving, local investment income and price changes, FX translation, fees/tax, other revaluations and an explicit unexplained balance. Separate gifts and newly included assets from recurring saving. Match transfers across included accounts. A loan draw adds equal cash and debt. Asset purchases, debt principal payments and AB dividends within the measured household boundary move value between lines. Use dated flows translated at transaction FX. Between flows, one exact convention is local value change × opening FX, plus closing local value × change in FX (base currency per local unit). This assigns the interaction to FX. With month-end balances alone, report the change and its unknown component.

**Two return measures.** Per account, time-weighted return (TWR) chains subperiod growth factors between external flows, isolating investment performance. With dated flows but only monthly valuations, label a cash-flow-weighted Modified Dietz estimate and flag large flows. Money-weighted return (XIRR) measures the investor's experience using dated opening capital and deposits as negatives, withdrawals and terminal value as positives. Disclose annualisation and flag absent or ambiguous solutions. For overall investment returns, combine eligible balances and remove internal flows before calculating either measure. Disclose coverage, fee/tax basis and stale marks. Household net-worth growth is a separate series. [CFA Institute GIPS methodology][gips] · [XIRR specification][xirr]

**Allocation and access.** Show gross asset weights by asset class, underlying economic currency, geography and liquidity, with liabilities separately. Distinguish a fund's quotation currency from its exposures. Show fund look-through where available and the unmapped share elsewhere. Rank the largest issuer, borrower group, custodian/platform and private company exposures separately. A P2P platform can hold many claims on one borrower. Show five liquidity tiers covering immediately spendable cash, normally saleable investments after settlement, P2P principal by maturity/recovery status, private company equity pending distribution or sale, and physical assets pending a buyer. Record earliest access, expected proceeds and uncertainty. An overdue loan contributes zero to runway until recovered.

## 3. Swedish taxation as a dated planning assumption

Assume a Swedish-resident individual for this section. Store legal owner, residence, instrument, wrapper, currency, basis evidence and income year independently. Keep pre-2025 history under its applicable rules. Display unknown tax basis and the value it affects.

| Income year | Prior 30 November government borrowing rate | Deemed yield | Standard effective annual tax above combined base | Tax-free base per person |
|---|---:|---:|---:|---:|
| 2025 | 1.96% | 2.96% | 0.888% | SEK 150,000 |
| 2026 | 2.55% | 3.55% | 1.065% | SEK 300,000 |

**ISK and kapitalförsäkring (KF).** The deemed yield is the greater of 1.25% and the prior 30 November *statslåneränta* plus one percentage point. For an ISK, sum quarter-opening values and qualifying inflows (exclude transfers from one's own ISKs), then divide by four. The resulting *schablonintäkt* is the capital base times deemed yield, ordinarily taxed at 30%. Apply the allowance once across the individual's ISK, KF and PEPP holdings through the automatic capital-income deduction, allocated to ISK first. Track each person's base even in a household view. [Skatteverket on ISK][isk] · [Skatteverket on the combined deduction][kf]

A KF is an insurance contract. The insurer owns the underlying assets and the policy can name a beneficiary and impose withdrawal terms. Model the base from opening annual value plus all first-half premiums and half of second-half premiums. A Swedish insurer pays *avkastningsskatt* and charges under its terms. A Swedish resident with a foreign KF generally accounts for it personally. Keep debits and personal tax relief separate in the cash forecast. Ordinary gains inside ISK/KF attract no additional disposal tax. [Policy mechanics][policy] · [Skatteverket on foreign KF][kf]

**Taxable custody and crypto.** For listed shares in an ordinary foreign brokerage account, calculate disposals in SEK (normally K4 section A), record dividends and foreign withholding separately, and estimate eligible foreign-tax credit. An eToro position may be a share or CFD. Classification follows the contract and underlying. Foreign-currency cash withdrawals or exchanges can create their own gain/loss. Direct crypto sales, swaps and spending are disposals, normally K4 D. Pool average SEK acquisition cost per coin type across wallets and exchanges. Gains are taxed at 30% and 70% of a loss is deductible. For the net-of-latent-tax view, subtract estimated tax on hypothetical disposals from gross net worth after sale costs. For example, an ordinary listed share with SEK 10,000 of unrealised gain implies about SEK 3,000 of latent tax before offsets. Show assumed offsets, uncovered basis and the valuation date. [Shares][shares] · [CFDs][cfd] · [Currency][fx] · [Foreign tax credit][credit] · [Crypto][crypto]

**P2P.** Split each payment into principal, interest, fees and any recovery. Ordinary interest is generally capital income taxed at 30%. Record gross interest and tax withheld separately. An expected credit loss can reduce economic value immediately. Tax recognition depends on claim, currency, disposal and evidence of definitive loss. For its unlisted SEK claims, Kameo describes K4 D and a 70% deductible recognised loss. Verify each platform's contract and annual statement before crediting a tax benefit. [Skatteverket on interest][interest] · [Kameo's loss guidance][kameo]

**Qualified shares in a closely held AB (3:12).** From income year 2026, a single *gränsbelopp* calculation replaces the two former methods. For shares held at year opening, it combines a pro-rata base (SEK 322,400 for a sole owner, capped across eligible companies), payroll space (normally half the positive excess of the owner's share of eligible prior-year payroll over SEK 644,800, capped at 50 times own or related-party cash pay), 11.55% on share basis above SEK 100,000, and unused K10 allowance carried forward without interest uplift. Dividends within the allowance face 20% personal tax. Excess generally faces earned-income taxation up to statutory limits. Compare phased dividends, immediate distribution and share sale with its acquisition basis. Each uses a different cash schedule. [Skatteverket 2026 calculation][three12] · [Dividend taxation][dividend]

## 4. What a wholly owned company is worth to its owner

| View | Calculation and use |
|---|---|
| Book equity (*eget kapital*) | Start from reported equity at period end. Import a closed monthly trial balance including current-year profit and tax accruals, then reconcile to the adopted annual accounts. If only annual data exists, carry its date forward visibly. [BFN K2, chapter 15][bfn] |
| Adjusted net asset value | Bridge from book equity to estimated sale values of assets, deduct doubtful receivables, unbooked obligations, disposal costs and incremental corporate tax. Split untaxed reserves into equity and latent tax. Swedish corporate tax is generally 20.6% of taxable profit. Retained after-tax profits have already borne corporate tax. A service company's earnings power may justify a separate evidenced sale range. [BFN K2][bfn] · [Skatteverket on AB tax][abtax] |
| Net extractable | For a dividend scenario, constrain payouts by distributable unrestricted equity, liquidity, working-capital needs and the statutory prudence test. Apply personal tax by year and show when cash arrives. A synthetic SEK 100,000 lawful dividend entirely inside unused allowance delivers SEK 80,000 to the owner. [Companies Act, chapters 17–18][abl] · [Dividend taxation][dividend] |

Display one selected company value in net worth, with method, date, source, range/confidence and an illiquid flag. A genuine owner-to-AB loan creates a personal receivable while the company's matching debt already reduces its equity. In a look-through view replace the shares with company assets and liabilities and eliminate both loan legs. An unconditional *aktieägartillskott* increases equity and ordinarily share tax basis. A conditional contribution needs a separate repayment-right record and distribution decision. Allocate any recognised right out of the company value to avoid counting it twice. [Skatteverket on shareholder contributions][tillskott]

## 5. Physical assets from purchase to sale

Track owner, item, quantity, condition, purchase date, all-in cost and valuation evidence. Begin at cost when better evidence is unavailable. As a fallback, straight-line depreciation spreads cost less residual value across useful life. Declining balance applies a percentage to the remaining value, useful for rapidly ageing hardware. Label both as estimates. Prefer recent completed Tradera/eBay sales matched by model, condition and market, net of fees and shipping. Save the date, sample size and range. Allow a dated manual appraisal when comparable sales are scarce. Kubera provides a precedent for dated manual values. [eBay sold-price research][ebay] · [Kubera value history][history]

On sale, retire the item and link the cash receipt. Lifetime realised gain equals net proceeds less acquisition cost, while the month's valuation change is net proceeds less the last carrying value. Keep operating income and expenses separate. Record whether the item is personal-use property, an investment or business equipment so its tax treatment follows its use and owner. [Skatteverket on other assets][other]

## 6. Delivery order and owner decisions

| Phase | Deliverable and acceptance check |
|---|---|
| MVP | Reconciled waterfall, liquidity and concentration, dated manual AB/gear values, savings rate, runway, goals and deterministic real/nominal FIRE scenarios. A transfer leaves household wealth unchanged and delaying a dividend delays available cash. |
| v2 | Flow-aware TWR/XIRR, look-through allocation, Swedish wrapper estimates, K10-informed extraction, basis coverage and historical Monte Carlo. Reconcile annual tax estimates to statements and replay the same market paths across scenarios. |
| Later | Correlated parametric simulations, flexible withdrawals, multi-year tax-aware drawdown, additional residence regimes and richer company/appraisal evidence. |

**Open decisions.** Which assets may fund retirement by default? Include unrestricted cash and listed investments, adding others at an explicit sale, maturity or payout. How should thin history appear? Preserve monthly balances and mark unattributed changes. Which Swedish estimates ship first? Start with per-person ISK/KF and a user-entered K10 allowance before automating payroll or sale scenarios.

[bengen]: https://www.financialplanningassociation.org/sites/default/files/2021-04/MAR04%20Determining%20Withdrawal%20Rates%20Using%20Historical%20Data.pdf
[cpi]: https://www.scb.se/pr0101-en
[pl]: https://projectionlab.com/help/run-chance-of-success
[milestones]: https://projectionlab.com/help/manage-milestones
[boldin]: https://help.boldin.com/en/articles/14452778-scenarios-best-practices
[kubera]: https://help.kubera.com/article/5-add-assets-kubera
[fastforward]: https://help.kubera.com/article/110-what-is-the-fast-forward-feature
[empower]: https://support-personalwealth.empower.com/hc/en-us/articles/201169740-Dashboard-Overview
[gips]: https://www.gipsstandards.org/standards/gips-standards-for-asset-owners/gips-standards-handbook-for-asset-owners/
[xirr]: https://support.microsoft.com/en-us/excel/functions/xirr-function
[isk]: https://www.skatteverket.se/privat/sparandeochinvesteringar/investeringssparkonto.4.5fc8c94513259a4ba1d800037851.html
[kf]: https://www.skatteverket.se/privat/skatter/forsakringar/avkastningsskattpautlandskalivforsakringar/utlandskkapitalforsakring.4.3684199413c956649b57c4b.html
[policy]: https://www.konsumenternas.se/sparande--pension/sparande/kapitalforsakringar/sa-fungerar-en-kapitalforsakring/
[shares]: https://www.skatteverket.se/privat/skatter/vardepapper/omaktier.4.50a6b4831275a0376d380001915.html
[cfd]: https://www.skatteverket.se/privat/skatter/vardepapper/omovrigavardepapper/derivat/cfdkontrakt.4.233f91f71260075abe8800022347.html
[fx]: https://www.skatteverket.se/privat/skatter/vardepapper/omovrigavardepapper/utlandskvaluta.4.233f91f71260075abe8800098753.html
[credit]: https://www.skatteverket.se/privat/internationellt/avrakningavutlandskskatt.4.7856a2b411550b99fb7800088114.html
[crypto]: https://www.skatteverket.se/privat/skatter/vardepapper/andratillgangar/kryptovalutor.4.15532c7b1442f256bae11b60.html
[interest]: https://www.skatteverket.se/privat/etjansterochblanketter/svarpavanligafragor/rantorochutdelning/privatrantorfaq/vilkaskattereglergallerforranteinkomsterochutdelningar.5.18e1b10334ebe8bc8000118462.html
[kameo]: https://www.kameo.se/lar-dig-mer/artiklar/deklaration-av-foerlust-vid-lantagares-konkurs-vad-aer-raenta-pa-raenta-effekten
[three12]: https://www.skatteverket.se/foretag/drivaforetag/foretagsformer/famansforetag/andradereglerfordelagareifamansforetaginforinkomstdeklarationen2027.4.4a54dc8b19aa6175a152359.html
[dividend]: https://www.skatteverket.se/foretag/drivaforetag/foretagsformer/famansforetag/utdelningfrandittfamansforetag.4.b1014b415f3321c0de27b1.html
[bfn]: https://www.bfn.se/wp-content/uploads/vl16-10-k2ar-kons2025.pdf
[abtax]: https://www.skatteverket.se/foretag/drivaforetag/foretagsformer/aktiebolag.4.5c13cb6b1198121ee8580002546.html
[abl]: https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/aktiebolagslag-2005551_sfs-2005-551/
[tillskott]: https://www4.skatteverket.se/rattsligvagledning/edition/2026.4/331685.html
[ebay]: https://www.ebay.com/help/selling/selling-tools/product-research?id=4853
[history]: https://help.kubera.com/article/93-add-asset-value-history
[other]: https://www.skatteverket.se/privat/skatter/vardepapper/andratillgangar.4.233f91f71260075abe8800099480.html
