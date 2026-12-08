// Checks for the Peak Solar Bid tab (web/src/peak/PeakBidTab.jsx), built on the Tender to Bid steps as
// the FDRE-X tab: the tender's terms (bidTerms.js), the HiGHS sizing request they make
// (web/src/bid/model.js lpPayload), the financial model on the sizing's result with the battery's
// Viability Gap Funding as a capital grant, the VGF rule (rules.js vgfFor), the dates, the money at
// stake and the forms' view, the tariff surface, the instant What-if on this tender, and the voice
// agent's tools against a stand-in for the tab.
// Run from the repository root:  node tools/check_peak_bid.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as E from "../web/src/rtc/engine.js";
import { DEFAULT_SETTINGS, TENDER, interimCostCr, keyDates, moneyAtStake, nonSolarMask, peakTerms, seciChargesCr, vgfOf } from "../web/src/peak/bidTerms.js";
import { vgfFor } from "../web/src/peak/rules.js";
import { STEP_IDS, defaultPeakBidState, formsView, fromSaved } from "../web/src/peak/bidState.js";
import { dsmFor, fillBenchmarks, lpPayload, missingInputs, modelInputs, opsFromLp, resourceProfiles } from "../web/src/bid/model.js";
import { liveModelRequest } from "../web/src/bid/liveModelRequest.js";
import { surfaceAxes, surfaceCell, surfaceSeed } from "../web/src/peak/surface.js";
import { AGENT_TOOLS, GREETING, STEPS, createToolRunner, liveSessionConfig, tenderBrief } from "../web/src/peak/bidAgent.js";
import { runWhatIf, whatIfFromBid } from "../web/src/whatif/model.js";

const prices = JSON.parse(readFileSync(new URL("../web/public/market/iex_hourly_prices.json", import.meta.url), "utf8"));
const count = (mask) => mask.reduce((a, v) => a + (v ? 1 : 0), 0);
const hourOf = (t) => t % 24;
const close = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// ---- 1. the terms
{
  const t = peakTerms(DEFAULT_SETTINGS, prices);
  assert.equal(count(t.supplyMask), 4 * 365, "4 hours every day");
  for (let i = 0; i < 8760; i += 1) if (t.supplyMask[i]) assert.ok(hourOf(i) >= 18 || hourOf(i) < 6, "only non-solar hours");
  const ev = peakTerms({ ...DEFAULT_SETTINGS, peakPlan: "evening" }, prices);
  for (let i = 0; i < 8760; i += 1) assert.equal(Boolean(ev.supplyMask[i]), hourOf(i) >= 18 && hourOf(i) < 22, "evening: 18:00–22:00");
  assert.ok(peakTerms(DEFAULT_SETTINGS, null).peak.pricesPending, "without the prices: the evening hours, flagged");
  assert.deepEqual(t.rules, [{ id: "peak", label: t.rules[0].label, basis: "monthly", hours: "all", target: 1, penaltyMultiple: 1.5, tolerance: 0.1 }]);
  assert.equal(peakTerms({ ...DEFAULT_SETTINGS, shortfall: "hard" }, prices).rules[0].penaltyMultiple, undefined, "meet every month: no penalty");
  assert.deepEqual({ ...t.purchase }, { enabled: true, maxShare: 0.05, market: "GDAM", chargesRsPerKwh: 0.3 });
  assert.equal(count(t.saleMask), 12 * 365, "sales in the non-solar hours only");
  assert.equal(peakTerms({ ...DEFAULT_SETTINGS, dayInjection: true }, prices).saleMask, null);
  assert.equal(peakTerms({ ...DEFAULT_SETTINGS, psm: true }, prices).psmRsPerKwh, 0.02);
  assert.ok(t.permitted.solar && t.permitted.bess && !t.permitted.wind && t.mandatory.bess, "solar and the battery, no wind");
  assert.equal(t.baseMw, 6000);
  assert.equal(t.minBidMw, 50);
  assert.equal(t.maxBidMw, 3000);
  assert.equal(t.years, 25);
  assert.ok(t.provenance.vgf && t.provenance.vgf.page > 0 && t.provenance.vgf.quote, "the VGF rate carries its page");
  console.log("ok   terms   4 non-solar hours a day, monthly 10% and 1.5×, 5% bought, sales in non-solar hours, solar + battery only, 50–3000 MW");
}

// ---- 2. the VGF rule (RfS 1.8, Annexure L) and the interim charging
{
  const ok = vgfFor({ points: 20, commissioning: "2028-03-01", bessMwh: 400 });
  assert.equal(ok.rateLakhPerMwh, 12);
  assert.ok(close(ok.totalCr, 48), "₹12 lakh/MWh × 400 MWh = ₹48 cr");
  assert.equal(vgfFor({ points: 20, commissioning: "2028-05-01", bessMwh: 400 }).rateLakhPerMwh, 15, "by 30.06.2028: ₹15 lakh/MWh as printed");
  assert.equal(vgfFor({ points: 19, commissioning: "2028-03-01", bessMwh: 400 }).totalCr, 0, "fewer than 20 points: none");
  assert.equal(vgfFor({ points: 20, commissioning: "2028-07-01", bessMwh: 400 }).totalCr, 0, "after both cut-offs: none");
  assert.equal(vgfFor({ claim: false, points: 50, commissioning: "2028-03-01", bessMwh: 400 }).totalCr, 0, "not claimed: none");
  assert.equal(vgfFor({ points: 20, commissioning: "2028-03-01", delayMonths: 3, bessMwh: 100 }).rateLakhPerMwh, 10.5, "3 months late: ₹1.5 lakh/MWh less");
  assert.equal(vgfFor({ points: 20, commissioning: "2028-03-01", delayMonths: 6, bessMwh: 100 }).rateLakhPerMwh, 10, "the cut stops at ₹2 lakh/MWh");
  assert.equal(vgfFor({ points: 20, commissioning: "2028-03-01", delayMonths: 7, bessMwh: 100 }).totalCr, 0, "beyond 6 months late: none");
  // from the bid: the commissioning defaults to the battery's SCSD from the PPA date
  assert.equal(vgfOf({ ppaDate: "2027-03-01" }, { bessMwh: 400 }).rateLakhPerMwh, 12, "SCSD 01.03.2028: the first band");
  assert.equal(vgfOf({ ppaDate: "2027-09-01" }, { bessMwh: 400 }).totalCr, 0, "SCSD 01.09.2028: past both cut-offs");
  assert.equal(interimCostCr(DEFAULT_SETTINGS, 100), 0, "solar with the battery: nothing bought");
  const six = interimCostCr({ solarPlan: "month18", interimPrice: 4 }, 100, 0.87);
  assert.ok(close(six, (100 * 4 * 365 * 0.5 / 0.87) * 1000 * 4 / 1e7), "six months of 4 MWh/MW a day through the battery at ₹4/kWh");
  console.log(`ok   VGF     ₹12 / ₹15 lakh/MWh by cut-off, 20 points, ₹0.5 lakh/MWh a month late to ₹2, none past 6 months; interim charging ₹${six.toFixed(2)} cr for 100 MW`);
}

// ---- 3. the sizing request
const base = () => {
  let st = defaultPeakBidState();
  st.fdrex = { ...st.fdrex, ppaDate: "2027-03-01" };
  st = fillBenchmarks(st, peakTerms(st.fdrex, prices));
  return st;
};
{
  const st = base();
  const t = peakTerms(st.fdrex, prices);
  assert.deepEqual(missingInputs(st, t), [], "the benchmark bid is complete");
  assert.ok(st.sources.solar && st.sources.bess && !st.sources.wind, "solar and the battery on, no wind");
  const p = lpPayload(st, t, resourceProfiles(st), prices);
  for (let i = 0; i < 8760; i += 1) assert.equal(p.ctx.demand[i], t.supplyMask[i] ? 100 : 0, "the contracted MW in the buyer's hours, nothing else");
  assert.equal(p.compliance[0].tolerance, 0.1);
  assert.equal(p.compliance[0].penaltyMultiple, 1.5);
  assert.equal(p.purchase.maxShare, 0.05);
  assert.deepEqual(p.saleMask, Array.from(nonSolarMask()));
  for (const k of ["solarMw", "bessMw"]) assert.equal(p.vars[k].locked, false, `${k}: the optimizer sizes it`);
  assert.ok(p.vars.windMw.locked && p.vars.windMw.value === 0, "no wind: fixed at nought");
  console.log("ok   request demand in the 4 hours only, tolerance and penalty, purchase at GDAM + charges, sale mask, wind at nought");
}

// ---- 4. the finance on a sizing result, with and without the VGF
{
  const st = base();
  const sizes = { solarMw: 330, windMw: 0, bessMw: 105, bessMwh: 440 };
  const life = Array.from({ length: 25 }, (_, k) => ({ year: k + 1, demandMwh: 146000, deliveredMwh: 140000, exportMwh: 90000, exportRevenueCr: 40, purchaseMwh: 2000, purchaseCostCr: 1.2, blockShortfallMwh: k > 20 ? 500 : 0 }));
  st.lp = { sizes, tariff: 5, lifetime: life, perYear: [{ year: 1, minMonthlyDfr: 0.95 }], market: "GDAM" };
  const run = (fdrex) => {
    const s2 = { ...st, fdrex: { ...st.fdrex, ...fdrex } };
    const t = peakTerms(s2.fdrex, prices);
    const { costs, fin, bess } = modelInputs(s2, t);
    const ops = opsFromLp(s2.lp, fin, bess, dsmFor(s2));
    const f = E.runFinancialModel(null, sizes, { costs, fin, bess, dfrTarget: 0, tariffLocked: false, ops, solveBy: "npv" });
    return { s2, t, costs, fin, bess, ops, f };
  };
  const off = run({ vgfClaim: false });
  const on = run({ vgfClaim: true, vgfPoints: 20 });
  assert.equal(off.fin.vgf, null, "not claimed: no grant");
  assert.ok(close(on.fin.vgf.totalCr, 12 * 440 / 100), "₹12 lakh/MWh × 440 MWh");
  assert.deepEqual(on.fin.vgf.shares, [0.3, 0.18, 0.18, 0.18, 0.16]);
  assert.ok(close(off.costs.otherCapexCr, seciChargesCr(sizes, 100)), "SECI's charges in the project cost");
  for (const r of [off, on]) assert.ok(Math.abs(r.f.equityIrr - r.fin.targetEquityIrr) < 1e-6, "solved for the target IRR");
  assert.ok(on.f.tariff < off.f.tariff, `the grant lowers the tariff: ₹${on.f.tariff.toFixed(3)} against ₹${off.f.tariff.toFixed(3)}`);
  assert.ok(close(on.f.vgf.total, on.fin.vgf.totalCr), "the model's grant is the bid's");
  assert.ok(close(on.f.vgf.at.reduce((a, b) => a + b, 0), on.f.vgf.total), "paid in full over its instalments");
  assert.ok(close(on.f.vgf.at[0], on.f.vgf.total * 0.3), "30% at commissioning");
  // the grant stays off the battery's gross block in every year (the reserve's interest runs the years twice)
  assert.ok(close(off.f.rows[0].grossBlock - on.f.rows[0].grossBlock, on.f.vgf.total, 1e-9), "year 1's gross block less the grant");
  const y22 = on.f.rows[21];
  assert.ok(Math.abs(y22.penalty - 500 * 1.5 * y22.tariff * 1e-4) < 1e-6, "the energy short beyond 10% at 1.5 × the tariff");
  const live = liveModelRequest({ state: on.s2, lp: on.s2.lp, finance: on.f, costs: on.costs, fin: on.fin, bess: on.bess, ops: on.ops, dfrTarget: 0, labels: on.t.workbookLabels });
  assert.ok(live.fin.vgf && close(live.fin.vgf.totalCr, on.fin.vgf.totalCr), "the workbook carries the grant");
  // with the solar at month 18, the six months' charging power is in the project cost
  const late = run({ vgfClaim: false, solarPlan: "month18", interimPrice: 4 });
  assert.ok(close(late.costs.otherCapexCr - off.costs.otherCapexCr, interimCostCr({ solarPlan: "month18", interimPrice: 4 }, 100)), "the interim charging capitalised");
  assert.match(late.t.workbookLabels.otherCapex, /six months' charging/);
  console.log(`ok   finance ₹${off.f.tariff.toFixed(3)}/kWh without the VGF, ₹${on.f.tariff.toFixed(3)} with ₹${on.f.vgf.total.toFixed(1)} cr of it; SECI's charges ₹${off.costs.otherCapexCr.toFixed(2)} cr; interim charging capitalised`);
}

// ---- 5. dates, money, the forms' view, a saved bid
{
  assert.deepEqual(keyDates("2027-03-01"), { ppa: "2027-03-01", financialClosure: "2027-09-01", scsd: "2028-03-01", solar: "2028-09-01", latestStart: "2028-09-01" });
  const m = moneyAtStake({ solarMw: 300, windMw: 50, bessMwh: 400 });
  assert.ok(close(m.emdRs, (9.68 * 300 + 1.796 * 400) * 1e5), "EMD on solar MW and battery MWh, wind ignored");
  assert.ok(close(m.pbgRs, (24.2 * 300 + 4.49 * 400) * 1e5));
  assert.ok(close(m.successRs, 700 * 1e5 * 1.18), "Success Charges on solar MW + battery MWh, with GST");
  const st = base();
  st.lp = { sizes: { solarMw: 330, windMw: 0, bessMw: 105, bessMwh: 440 }, tariff: 5 };
  st.fdrex.psm = true;
  const v = formsView(st);
  assert.deepEqual({ ...v.inputs }, { contractedMw: 100, effectiveDate: "2027-03-01", solarMw: 330, windMw: 0, essMwPerMw: 1.05, essMwhPerMw: 4.4, extraEssMwhPerMw: 0, psm: true, gstRate: 0.18 });
  const back = fromSaved(JSON.parse(JSON.stringify(st)));
  assert.deepEqual(back.fdrex, st.fdrex, "a saved bid comes back");
  assert.equal(back.sources.wind, false, "no wind, whatever was saved");
  assert.equal(fromSaved({ version: 4, tenderKind: "fdrex", bid: { baseMw: 50 } }).bid.baseMw, 100, "an FDRE-X bid does not open here");
  assert.deepEqual(STEPS, STEP_IDS, "the agent's steps are the tab's");
  console.log("ok   dates (SCSD 12 months, solar 18), EMD / PBG / Success Charges, the bid forms' view, a saved bid");
}

// ---- 6. the tariff surface (solar × battery) and the What-if on this tender
{
  const st = base();
  const ax = surfaceAxes(st);
  assert.equal(ax.solarGrid.length, 7);
  assert.equal(ax.windGrid.length, 7);
  assert.equal(ax.yKey, "bessMw");
  const seed = surfaceSeed(st, prices);
  assert.equal(seed.tender, "peak");
  const t0 = Date.now();
  const cell = surfaceCell(seed, ax, 3, 3, prices);
  const ms = Date.now() - t0;
  assert.equal(cell.sizes.windMw, 0);
  assert.ok(cell.sizes.bessMwh >= cell.sizes.bessMw * 4, "at least 4 hours of storage");
  assert.ok(Number.isFinite(cell.tariff), "a tariff for a mid-grid design");
  const none = surfaceCell(seed, { ...ax, solarGrid: [0] }, 0, 0, prices);
  assert.equal(none.feasible, false, "no solar: off the surface");
  // the What-if: no wind whatever the case says
  const w = runWhatIf({ ...seed, solarMwac: 300, windMw: 50, bessMw: 110, bessHours: 4 }, { prices });
  assert.ok(Number.isFinite(w.finance.tariffNeeded));
  const wf = whatIfFromBid({ ...st, lp: { sizes: { solarMw: 330, windMw: 0, bessMw: 105, bessMwh: 440 }, tariff: 5 } }, peakTerms(st.fdrex, prices));
  assert.equal(wf.tender, "peak");
  console.log(`ok   surface ${ax.solarGrid.length} × ${ax.windGrid.length} solar × battery mixes, ${ms} ms a cell (${cell.sizes.solarMw} MWac + ${cell.sizes.bessMw} MW: ₹${cell.tariff.toFixed(2)}); What-if on the Peak terms`);
}

// ---- 7. the voice agent against a stand-in for the tab
{
  let state = base();
  const shown = [];
  const lp = {
    sizes: { solarMw: 330, windMw: 0, bessMw: 105, bessMwh: 440 }, tariff: 5.1, lowerBound: 5.05, market: "GDAM", flatPrice: null,
    perYear: [{ year: 1, rules: [{ id: "peak", basis: "monthly", tolerance: 0.1, withinTolerance: true, penaltyMultiple: 1.5 }] }],
    lifetime: Array.from({ length: 25 }, (_, i) => ({ year: i + 1, demandMwh: 146000, deliveredMwh: 140000, exportMwh: 90000, exportRevenueCr: 40, monthlyPenaltyMwh: 0, blockShortfallMwh: 0, purchaseMwh: 2000, purchaseCostCr: 1.2 })),
  };
  const ctx = {
    getState: () => state,
    apply: (fn) => { state = fn(state); },
    getTerms: () => peakTerms(state.fdrex, prices),
    getPrices: () => prices,
    goto: (step) => { shown.push(step); state = { ...state, step }; },
    highlight: () => {},
    runSizing: async () => { state = { ...state, lp }; return lp; },
    stopSizing: () => {},
    getRun: () => null,
    showTrace: () => {},
  };
  const run = createToolRunner(ctx);
  const names = AGENT_TOOLS.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, "no tool twice");
  for (const t of AGENT_TOOLS) assert.deepEqual([...t.parameters.required].sort(), Object.keys(t.parameters.properties).sort(), t.name);
  const session = liveSessionConfig({ backendModel: "gpt-6-luna", voice: "marin", greeting: GREETING });
  assert.ok(/Peak Solar/.test(session.instructions) && /24,000|24000/.test(session.instructions));
  assert.ok(!/FDRE-X/.test(session.instructions + session.delegation.responses.instructions), "nothing of FDRE-X in the prompts");
  for (const b of tenderBrief()) assert.ok(b.sources.length && b.sources.every((q) => q.page > 0 && q.quote), "the brief rests on quoted pages");
  const hits = await run("tender_lookup", { query: "viability gap funding" });
  assert.ok(hits.matches.length > 0 && hits.matches[0].page > 0);
  let res = await run("set_input", { key: "bidMw", value: 3500 });
  assert.equal(res.ok, false, "beyond 3000 MW refused");
  res = await run("set_input", { key: "bidMw", value: 200 });
  assert.equal(state.bid.baseMw, 200);
  res = await run("set_input", { key: "solarPlan", value: "month18" });
  assert.equal(state.fdrex.solarPlan, "month18");
  res = await run("set_input", { key: "vgfPoints", value: 25 });
  assert.equal(state.fdrex.vgfPoints, 25);
  res = await run("set_input", { key: "use.bess", value: false });
  assert.equal(res.ok, false, "the battery is mandatory");
  await run("set_input", { key: "bidMw", value: 100 });
  await run("set_input", { key: "solarPlan", value: "withBattery" });
  res = await run("run_optimizer", {});
  assert.notEqual(res.ok, false, `the optimizer runs: ${JSON.stringify(res).slice(0, 200)}`);
  const r = await run("get_results", {});
  assert.ok(r.vgf && r.vgf.totalCr > 0, "the results name the VGF");
  const fin = await run("get_financials", {});
  assert.ok(fin.vgfCr > 0 && Number.isFinite(fin.bidTariff) && fin.vgfPaidCr.length === 5, "the financials carry the grant");
  console.log(`ok   agent   ${names.length} tools, Peak prompts, lookup with pages, inputs and limits, sizing, VGF ₹${r.vgf.totalCr.toFixed(1)} cr in the results`);
}
console.log("OK  Peak Solar Bid tab: the tender's terms, the VGF, the HiGHS request, the financial model, the surface, What-if and the agent");
