# DMRC bid (solar with a co-located battery, 500 MU a year)

The **DMRC Bid** tab works a bid for Delhi Metro Rail Corporation's Contract Package ORE/01, RfS
dated 19.11.2026: "Supply of RE Power from ISTS Connected Generating Plant comprising of Solar PV
System along with Co-Located Battery Energy Storage System (BESS), under Competitive Bidding". The
RfS (224 pages) is in `web/public/tenders/dmrc-ore-01/`. Its Section 8 (the BOQ, an Excel sheet) and
its Section 10 (the PPA) are separate documents and have not been provided; the tab says so.

The tab is built as the Peak Solar Bid tab (`docs/PEAK.md`): the tender's documents and conditions,
what the bid plans on, then the shared Design, Finance inputs, Size (HiGHS, `engine/sizing/rtc_lp.py`)
and Financial model steps with the formula workbook. What differs is the tender: DMRC buys **energy
against its own hourly load**, not a contracted MW.

## What the tender asks

| | DMRC ORE/01 | Clause |
| --- | --- | --- |
| Energy | 500 MU a year (the Annual Energy Offtake): 250 MU in the solar hours against DMRC's hourly load of Annexure F, and 250 MU in the non-solar hours through the battery | RfS 6.1, 9.1 |
| The battery | At least 685 MWh delivered a day (150 MW × 4 h + 85 MW × 1 h) in one discharge, charged in the solar hours only and full by 17:00; DMRC names the hours day by day and may take other shapes (130 MW × 4 h + 82.5 MW × 2 h) | RfS 6.2, 9.1 |
| Guarantees | The developer generates 475 MU a year (225 solar hours + 250 non-solar); DMRC takes 450 MU (200 + 250) | RfS 6.1 |
| Shortfall | The energy short of the guaranteed generation × 1.5 × the tariff, + GST, counted apart for the solar and the non-solar hours | RfS 9.2, 9.4 |
| Excess | DMRC has the first right to energy above 500 MU, at 60% of the tariff | RfS 9.1 |
| Plant | Solar PV with a co-located battery owned by the developer, anywhere in India, at most 2 locations, at 220 kV or above on the ISTS; connectivity for 150 MW | RfS 3.1, 3.4, 6.2, 7.1 |
| Tariff | One fixed tariff in ₹/kWh, two decimals, for 25 years; the lowest tariff of the e-reverse auction wins the whole contract | RfS 5.2, 5.3, 42.2 |
| Dates | Supply starts 15 months from the Letter of Award (SCSD); PBG in 30 days, PPA in 60; a start after 30.06.2028 costs more and can cut the tariff by ₹0.85/kWh | RfS 10.5, 19.1, 22 |
| Money | EMD ₹23.9 crore; PBG ₹59.73 crore; Contract Bank Guarantee of one year's guaranteed offtake at the tariff; net worth ₹240 crore | RfS 18.1, 19, 36.1 |

## The steps

1. **Tender & documents** (`DocumentsStep.jsx`, `pack.js`): the RfS and the two parts not provided,
   the dates of the Bid Information Sheet (marked "Passed" once behind today), how the bid goes in 16
   steps, the 25 formats of Section 9 with their pages, and 12 points to raise with DMRC.
2. **Bid conditions** (`ConditionsStep.jsx`, `terms.js`): 113 conditions in 9 groups, each quoted
   word for word with its clause and a link to its page.
3. **Bid inputs** (`BidInputs.jsx`, `bidTerms.js`): which figure of Annexure F's ranges the solar-hour
   load follows (lower, middle or upper), the solar-hour energy the revenue is planned on (250 MU, or
   the 200 MU DMRC guarantees), how the battery's 685 MWh is placed (four shapes), the shortfall plan
   (pay the penalty, or supply in full), whether the surplus is sold on the exchange, the Letter of
   Award's date with every date that follows it, and the money at stake.
4. **Design**, 5. **Finance inputs**, 6. **Size**, 7. **Financial model**: the shared Tender to Bid
   steps (`web/src/bid/`), on this tender's terms.

Not in the tab yet: filling the bid formats, the voice agent, the What-if, the Arena and the
15-minute dispatch.

## How the tender is modelled

`dmrcTerms(settings)` (`web/src/dmrc/bidTerms.js`) gives the terms the sizing and the model work to.

- **Demand** (`load.js` `buildDemand`): a year of MW hour by hour at the delivery point, passed to the
  engine as `ctx.demand` (`lpPayload` reads `terms.demand`). From 06:00 to 17:00 it is Annexure F's
  load (the chosen figure of each range, by month, Monday to Saturday or Sunday; the model's year
  starts on a Monday), scaled so that the year comes to the solar-hour energy planned on. From 17:00
  it is the battery's 685 MWh under the chosen shape. From 00:00 to 06:00 it is zero.
- **Annexure F** is a picture in the PDF: its 18 × 24 ranges were transcribed into `load.js` and
  checked against the page. One cell is printed with the larger figure first (21:00, December,
  Sunday: "124-117"); it is read as 117 to 124 and raised as a query.
- **Solar hours and non-solar hours** are not defined in the RfS. The model takes 06:00 to 17:00 as
  the solar hours: the annexure's load is at most 100 MW until 17:00 and up to 150 MW from 17:00, the
  hour by which the battery is to be full.
- **Rules**: the non-solar hours are a monthly floor of 100% over the battery's hours with a penalty
  of 1.5 × the tariff (delivery never exceeds the load in an hour, so a shortfall cannot be made up
  later and the months' shortfalls are the year's); with "Supply in full" the floor is hard. The solar
  hours are a hard annual floor of 90% (225 of 250 MU).
- **Connectivity**: 150 MW (`state.bid.baseMw`), the most delivered or sold in an hour.
- **Surplus**: sold hour by hour at the chosen IEX market's price when the bid says so. DMRC's first
  right at 60% of the tariff is not modelled.
- **No VGF, no bought power**: any VGF passes into the tariff as a Change in Law (RfS 4); all of the
  energy is the project's own (RfS 9.1).
- **Not in the model**: GST on penalties, the bank guarantees' commission, the delay penalties, the
  two-location split.

## A first sizing (benchmark inputs, 16 December 2026)

Solar at ₹4.0 cr/MWac, the battery at ₹0.8 cr/MWh (4 hours), 75% debt at 9% over 18 years, a 14%
equity IRR, the surplus sold on IEX GDAM, the Letter of Award on 15.03.2027:

| Case | Solar, MWac | Battery, MW / MWh | Tariff, ₹/kWh |
| --- | --- | --- | --- |
| As the tab opens (lower load figures, 150 MW × 4 h + 85 MW × 1 h, penalty) | 364 | 231 / 924 | 6.02 (6.03 in the financial model) |
| Battery's hours supplied in full | 401 | 239 / 958 | 6.19 |
| Surplus not sold | 302 | 231 / 923 | 7.22 |
| Revenue on DMRC's guaranteed 200 MU in the solar hours | 339 | 224 / 896 | 6.17 |
| Battery as 130 MW × 4 h + 82.5 MW × 2 h | 357 | 220 / 880 | 5.92 |
| Upper load figures | 352 | 227 / 908 | 5.94 |

These are screening tariffs of the sizing on benchmark costs, not a bid: the bidder's own CUF, costs
and financing go in on the Design and Finance inputs steps.

## Files

| File | What |
| --- | --- |
| `web/src/dmrc/terms.js` | The conditions, each with clause, page and quote; `TENDER`, the numbers the model applies |
| `web/src/dmrc/pack.js` | Documents, dates, bid process, formats, queries |
| `web/src/dmrc/load.js` | Annexure F's table and the year of demand |
| `web/src/dmrc/bidTerms.js` | `dmrcTerms`, `keyDates`, `moneyAtStake`, the settings |
| `web/src/dmrc/bidState.js` | The tab's state: `defaultDmrcBidState`, `fromSaved` |
| `web/src/dmrc/DmrcBidTab.jsx` and the step components | The tab |
| `web/db/migrations/023_dmrc_module.sql` | Saved bids of module `dmrc` |
| `tools/check_dmrc_content.mjs` | Every quote on its PDF page; the annexure's table and totals |
| `tools/check_dmrc_bid.mjs` | Terms, demand, state, the sizing request, dates and money |

Shared code changed for this tab: `lpPayload` takes `terms.demand`; a rule may carry its own wording
for the Size step and the checklist (`sizingText`, `tenderText`); a monthly rule with a penalty that
falls short is shown as noted, not failed.
