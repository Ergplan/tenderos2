// The DMRC Bid tab's state (DmrcBidTab.jsx): the Tender to Bid state with this tender, what a new bid
// starts from, and a saved bid read back. Plain JavaScript, used in Node by tools/check_dmrc_bid.mjs.
// The tender's own choices (the load case, the battery's hours, the offtake, the shortfall plan and the
// Letter of Award's date) live under `dmrc`; `tenderKind: "dmrc"` marks the bid as this tender's.
import { defaultBidState, defaultLosses, mergeBidState } from "../bid/model.js";
import { DEFAULT_SETTINGS, TENDER, TENDER_ID, settingsOf } from "./bidTerms.js";

export const STEP_IDS = ["documents", "conditions", "bid", "sources", "financeInputs", "size", "finance"];

/** The DMRC bid when nothing is entered: solar and the battery on, the connectivity of 150 MW, the surplus sold on the green exchange. */
export function defaultDmrcBidState() {
  const base = defaultBidState();
  return {
    ...base,
    step: "documents",
    tender: TENDER_ID,
    tenderKind: "dmrc",
    bid: { baseMw: TENDER.maxMw, greenshoe: false }, // the connectivity: the tender buys energy, not a contracted MW
    sources: { ...Object.fromEntries(Object.keys(base.sources).map((k) => [k, false])), solar: true, bess: true },
    market: { ...base.market, sell: true, source: "GDAM" },
    dmrc: { ...DEFAULT_SETTINGS },
    losses: defaultLosses(), // to the delivery point, each technology's transformer included (RfS 8.8)
  };
}

/** A saved bid (this browser's, or one opened from the library) as the tab's state. */
export function fromSaved(saved) {
  if (!saved || saved.version !== 4 || saved.tenderKind !== "dmrc") return defaultDmrcBidState();
  const merged = mergeBidState(saved);
  return {
    ...merged,
    tender: TENDER_ID,
    tenderKind: "dmrc",
    bid: { baseMw: TENDER.maxMw, greenshoe: false },
    sources: { ...merged.sources, wind: false, hydro: false, biomass: false, thermal: false, solar: true, bess: true }, // solar with a battery only (RfS 3.1)
    step: STEP_IDS.includes(saved.step) ? saved.step : "documents",
    dmrc: settingsOf(saved.dmrc),
    losses: saved.losses ? { ...defaultLosses(), ...saved.losses } : defaultLosses(),
  };
}
