// Checks for the DMRC Bid tab's model side (web/src/dmrc/bidTerms.js, bidState.js, load.js): the
// terms the sizing and the financial model work to, the year of demand, the sizing request, the dates
// from the Letter of Award, the money at stake, and a saved bid read back.
// Run from the repository root:   node tools/check_dmrc_bid.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as E from "../web/src/rtc/engine.js";
import { DEFAULT_SETTINGS, LOA_BY, OFFTAKES, SHORTFALL_MODES, TENDER, VALID_TO, demandOf, dmrcTerms, keyDates, moneyAtStake, settingsOf } from "../web/src/dmrc/bidTerms.js";
import { STEP_IDS, defaultDmrcBidState, fromSaved } from "../web/src/dmrc/bidState.js";
import { LOAD_CASES, NIGHT_PLANS, dayShape } from "../web/src/dmrc/load.js";
import { fillBenchmarks, lpPayload, missingInputs, modelInputs, peakMask, plantMw, resourceProfiles } from "../web/src/bid/model.js";

const prices = JSON.parse(readFileSync(new URL("../web/public/market/iex_hourly_prices.json", import.meta.url), "utf8"));
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);

// ---- the terms
const terms = dmrcTerms(DEFAULT_SETTINGS);
assert.equal(terms.demand.length, E.HOURS, "a year of demand, hour by hour");
near(terms.load.solarMwh, 250000, 30, "250 MU in the solar hours");
near(terms.load.nightMwh, 685 * 365, 30, "685 MWh a day through the battery");
assert.ok(Math.max(...terms.demand) <= TENDER.maxMw, "never above the 150 MW of connectivity");
assert.equal(terms.baseMw, null, "energy, not a contracted MW");
assert.equal(terms.connectivityMw, 150);
assert.deepEqual(terms.permitted, { solar: true, wind: false, hydro: false, biomass: false, thermal: false, bess: true });
assert.deepEqual(terms.mandatory, { solar: true, bess: true });
assert.equal(terms.years, 25);
assert.equal(terms.purchase, null, "no bought power: all of the energy is the project's");
assert.equal(terms.vgf(), null);
const [night, solar] = terms.rules;
assert.deepEqual([night.id, night.basis, night.hours, night.target, night.penaltyMultiple], ["night", "monthly", "peak", 1, 1.5]);
assert.deepEqual([solar.id, solar.basis, solar.hours, solar.target], ["solar", "annual", "offpeak", 0.9]);
assert.equal(TENDER.aggSolarMu / TENDER.aeoSolarMu, 0.9, "225 of 250 MU");
assert.equal(TENDER.aggNightMu, TENDER.aeoNightMu, "the whole 250 MU of the non-solar hours is guaranteed");
assert.equal(TENDER.aeoSolarMu + TENDER.aeoNightMu, TENDER.aeoMu);
assert.equal(TENDER.ageoSolarMu + TENDER.ageoNightMu, TENDER.ageoMu);
assert.equal(TENDER.aggSolarMu + TENDER.aggNightMu, TENDER.aggMu);
// the battery's hours are the "peak" mask: every hour with demand from 17:00, none before
const mask = peakMask(terms.peak);
for (let t = 0; t < E.HOURS; t += 1) assert.equal(mask[t] === 1, t % 24 >= 17 && terms.demand[t] > 0, `hour ${t}`);
// with "Supply in full" the non-solar rule is a hard floor
assert.equal(dmrcTerms({ shortfall: "hard" }).rules[0].penaltyMultiple, undefined);
assert.deepEqual(Object.keys(SHORTFALL_MODES), ["penalty", "hard"]);
// planning on DMRC's guaranteed offtake: 200 MU in the solar hours, the same share held
const ageo = dmrcTerms({ offtake: "ageo" });
near(ageo.load.solarMwh, 200000, 30, "200 MU when only the guarantee is planned on");
assert.equal(ageo.rules[1].target, 0.9);
assert.equal(OFFTAKES.aeo.solarMu, 250);
// every choice gives a year of the same energy; only its shape differs
for (const c of Object.keys(LOAD_CASES)) for (const p of Object.keys(NIGHT_PLANS)) {
  const d = demandOf({ loadCase: c, nightPlan: p });
  near(d.solarMwh + d.nightMwh, 500025, 60, `${c}/${p}: 500 MU a year`);
}
assert.deepEqual(dayShape({ nightPlan: "evening" }, 3, false).slice(17), [0, 150, 150, 150, 150, 85, 0]);
assert.deepEqual(dayShape({ nightPlan: "long" }, 3, false).slice(17), [82.5, 130, 130, 130, 130, 82.5, 0]);
// an unknown setting falls back to the default
assert.deepEqual(settingsOf({ loadCase: "x", nightPlan: "y", offtake: "z", shortfall: "q" }), { ...DEFAULT_SETTINGS });

// ---- the state
const fresh = defaultDmrcBidState();
assert.equal(fresh.tenderKind, "dmrc");
assert.equal(fresh.step, "documents");
assert.equal(fresh.bid.baseMw, 150);
assert.deepEqual(Object.entries(fresh.sources).filter(([, on]) => on).map(([k]) => k).sort(), ["bess", "solar"]);
assert.equal(plantMw(fresh, terms), 150, "the connection the sizing works within");
assert.deepEqual(STEP_IDS, ["documents", "conditions", "bid", "sources", "financeInputs", "size", "finance"]);
// a saved bid comes back as it was; another tender's bid, or wind switched on, does not
const saved = JSON.parse(JSON.stringify({ ...fresh, step: "size", dmrc: { ...fresh.dmrc, nightPlan: "long", loaDate: "2027-03-15" }, sources: { ...fresh.sources, wind: true } }));
const back = fromSaved(saved);
assert.deepEqual([back.step, back.dmrc.nightPlan, back.dmrc.loaDate, back.sources.wind], ["size", "long", "2027-03-15", false]);
assert.equal(fromSaved({ ...saved, tenderKind: "peak" }).step, "documents");
assert.equal(fromSaved(null).tenderKind, "dmrc");

// ---- the sizing request
let state = { ...fresh, dmrc: { ...fresh.dmrc, loaDate: "2027-03-15" } };
const t2 = dmrcTerms(state.dmrc);
assert.ok(missingInputs(state, t2).length > 0, "a new bid still needs its design and finance inputs");
state = fillBenchmarks(state, t2);
assert.deepEqual(missingInputs(state, t2), [], "the benchmarks complete it");
const payload = lpPayload(state, t2, resourceProfiles(state), prices);
assert.equal(payload.ctx.demand.length, E.HOURS);
near(payload.ctx.demand.reduce((a, b) => a + b, 0), 500025, 60, "the request's demand is DMRC's load");
assert.equal(payload.ctx.plantMw, 150);
assert.deepEqual(payload.compliance, [
  { id: "night", label: "Supply in the non-solar hours", basis: "monthly", hours: "peak", target: 1, penaltyMultiple: 1.5 },
  { id: "solar", label: "Supply in the solar hours", basis: "annual", hours: "offpeak", target: 0.9 },
]);
assert.deepEqual(payload.peakMask, Array.from(mask));
assert.equal(payload.purchase, undefined);
assert.equal(payload.saleMask, undefined, "a sale is allowed at any hour");
assert.equal(payload.vars.windMw.locked && payload.vars.windMw.value === 0, true, "no wind");
assert.equal(payload.ctx.sellSurplus, true);
assert.equal(payload.ctx.surplusPrice.length, E.HOURS, "the surplus at the exchange's hourly price");
assert.equal(payload.fin.codDate, "2028-06-15", "the model's COD is the SCSD");
assert.equal(payload.fin.years, 25);
const inputs = modelInputs(state, t2);
assert.equal(inputs.fin.blockPenaltyMultiple, 1.5, "the shortfall penalty reaches the financial model");
assert.equal(inputs.fin.vgf, null);
assert.equal(inputs.costs.otherCapexCr, 0);
// with the sale off nothing is sold
assert.equal(lpPayload({ ...state, market: { ...state.market, sell: false } }, t2, resourceProfiles(state), prices).ctx.sellSurplus, false);

// ---- the dates
const d = keyDates("2027-03-15");
assert.deepEqual([d.pbg, d.pbgLatest, d.ppa, d.locationChange, d.connectivity, d.approvals, d.scsd, d.latestStart, d.expiry, d.afterIstsDate],
  ["2027-04-14", "2027-05-14", "2027-05-14", "2027-06-15", "2027-11-14", "2028-02-14", "2028-06-15", "2029-03-15", "2053-06-15", false]);
assert.equal(keyDates(null), null);
assert.equal(LOA_BY, "2027-03-30", "the latest LoA for an SCSD by 30.06.2028");
assert.equal(keyDates(LOA_BY).afterIstsDate, false);
assert.equal(keyDates("2027-04-05").afterIstsDate, true);
assert.equal(VALID_TO, "2027-04-09", "120 days from 10.12.2026");
assert.equal(dmrcTerms({ loaDate: "2027-03-15" }).supplyStart, "2028-06-15");

// ---- the money
const m = moneyAtStake(5);
assert.deepEqual([m.emdRs, m.pbgRs, m.netWorthRs], [23.9e7, 59.73e7, 240e7]);
assert.equal(m.cbgRs, 225e7, "450 MU at ₹5.00/kWh");
near(m.delayPerDayRs, (450e6 / 365) * 5 * 1.25 * 1.18, 1, "a day's guaranteed offtake x 1.25, with GST");
assert.equal(m.tenderFeeRs, 23600);
assert.equal(moneyAtStake(null).cbgRs, null);

console.log("ok: DMRC terms, demand, state, sizing request, dates and money");
