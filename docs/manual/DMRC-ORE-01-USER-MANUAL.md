# DMRC Bid tab: user manual

For a bid to Delhi Metro Rail Corporation's Contract Package ORE/01 (RfS dated 19.11.2026): 500 MU of
renewable power a year for 25 years from a solar plant with a co-located battery.

Open **DMRC Bid** in the sidebar. The tab has seven steps; work them left to right. Your work is kept
in this browser as you go. **Save** puts it in the library for your team, **Export** writes a bid
file, and **Reset inputs** clears the tab.

## 1. Tender & documents

- Open the RfS from its card. The BOQ (Section 8) and the PPA (Section 10) are separate documents on
  the portal and are not here: get them before you bid.
- The dates come from the Bid Information Sheet. A date behind today is marked "Passed": check the
  CPP portal for a corrigendum.
- "Bid formats" lists Formats 9.1 to 9.20 with the package each goes in and its page.
- "Points to raise with DMRC" lists where the RfS is unclear, with the pages to cite.

## 2. Bid conditions

113 conditions, grouped. Each shows what the RfS requires, its exact words, and a link to the page.
Use the buttons at the top to see one group.

## 3. Bid inputs

| Choice | What it does |
| --- | --- |
| Which figure of each range the load follows | Annexure F gives each hour's load as a range. Choose the lower, middle or upper figures; the year is scaled to the energy DMRC takes |
| Energy DMRC takes in the solar hours | 250 MU (all it may take) or 200 MU (only what it guarantees) |
| The battery's hours | How the 685 MWh a day is placed after 17:00: four shapes |
| Shortfall | Pay 1.5 × the tariff on what the battery's hours fall short, or size to supply them in full |
| Sell the surplus | Sell what DMRC does not take on IEX, or curtail it |
| Letter of Award | Enter the date you expect. Every later date follows from it |

The table under "The battery's hours" shows one day of the load the plant is sized for, beside the
annexure's range. Pick a month and Weekdays or Weekend.

If the Letter of Award is after 30.03.2027 the start of supply falls after 30.06.2028 and the tab
warns you: a start after that date can cost ₹0.85/kWh of tariff for the whole term.

## 4. Design

Solar and the battery are on; the other sources are not allowed by this tender. Enter your CUF,
costs and losses, or press **Use benchmarks**. Leave a capacity on "optimise" for HiGHS to size it,
or fix it.

## 5. Finance inputs

Debt share, interest, tenor, target equity IRR and the rest. **Use benchmarks** fills what is empty.
Press **Size the plant** when nothing is missing.

## 6. Size

HiGHS finds the solar and battery that give the lowest 25-year tariff for your target IRR, hour by
hour against DMRC's load. It takes about half a minute. The checklist under the result shows each
tender condition against the sized plant.

## 7. Financial model

The tariff the target IRR needs, the returns, DSCR and project cost, and the 25-year statements.
Enter the tariff you mean to quote to see its returns. **Download** gives the formula workbook.

## What the model does not include

- Filling the bid formats, the voice agent, the What-if, the Arena and the 15-minute dispatch.
- DMRC's right to energy above 500 MU at 60% of the tariff: the surplus is sold at the exchange's
  price, or not at all.
- GST on penalties, the bank guarantees' commission, delay penalties, and a split over two locations.
