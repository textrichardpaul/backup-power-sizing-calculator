"use strict";

/*
 * Tests for the sizing maths in ../index.html.
 *
 * The calculator script is extracted from index.html and run in a Node vm
 * with a minimal DOM stub (the script wires up DOM elements at load; the
 * stub absorbs those calls). The pure maths (compute, makeRow, buildVerdicts)
 * is then exercised directly against hand-computed expectations.
 *
 * Run: node test/calculator.test.js
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const src = blocks.find((b) => b.includes("var CATALOG"));
if (!src) {
  console.error("FAIL: could not find the calculator script in index.html");
  process.exit(1);
}

/* Minimal DOM stub: every element is a callable proxy that absorbs
   property reads, writes, and method calls. */
function makeEl() {
  const fn = function () { return el; };
  const el = new Proxy(fn, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => "";
      if (p === "style") return {};
      if (p === "dataset") return {};
      return el;
    },
    set() { return true; },
    apply() { return el; }
  });
  return el;
}

const sandbox = {
  console,
  document: {
    getElementById: () => makeEl(),
    createElement: () => makeEl(),
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    addEventListener: () => {}
  }
};
vm.createContext(sandbox);
vm.runInContext(
  src + "\n;globalThis.__api = { compute: compute, makeRow: makeRow, buildVerdicts: buildVerdicts, correctFieldValue: correctFieldValue, correctDurationValue: correctDurationValue, heaterRuntimeHours: heaterRuntimeHours, cpapSleepHours: cpapSleepHours, focusTargetAfterRemoval: focusTargetAfterRemoval, focusSelectorAfterRebuild: focusSelectorAfterRebuild, state: state, USABLE: USABLE };",
  sandbox
);
const api = sandbox.__api;

/* ---------- assertion helpers ---------- */
let failures = 0;
function check(caseName, field, actual, expected, tol) {
  const t = tol === undefined ? 0 : tol;
  const ok = typeof expected === "number"
    ? Math.abs(actual - expected) <= t
    : actual === expected;
  if (!ok) failures += 1;
  console.log(
    "  [" + (ok ? "PASS" : "FAIL") + "] " + field +
    ": expected " + expected + ", actual " +
    (typeof actual === "number" ? Math.round(actual * 100) / 100 : actual)
  );
}

function runCase(name, items, duration, expected) {
  console.log("Case: " + name);
  api.state.rows = items.map((pair) => api.makeRow(pair[0], pair[1]));
  api.state.durationHours = duration;
  const r = api.compute();
  Object.keys(expected).forEach((field) => {
    const tol = Number.isInteger(expected[field]) ? 0 : 0.01;
    check(name, field, r[field], expected[field], tol);
  });
  return r;
}

/* ---------- Case 1: fridge plus lights, overnight ----------
   Fridge: 150 W at 50% duty, hours capped at the 12 h window: 150 x 0.5 x 12 = 900 Wh
   Lights x5: 10 W each, 6 h: 10 x 1 x 6 x 5 = 300 Wh
   Total 1,200 Wh. Daily: 150 x 0.5 x 24 + 300 = 2,100 Wh, avg draw 87.5 W.
   Running 150 + 50 = 200 W; fridge surge extra 800 - 150 = 650; peak 850 W.
   Nameplate need 1,200 x 1.25 / 0.85 = 1,764.71, so the 2,000 Wh class.
   Inverter: smallest step clearing 850 W is 1,000 W. */
runCase("Fridge plus lights overnight (12 h)",
  [["fridge", 1], ["lights", 5]], 12,
  { totalWh: 1200, dailyWh: 2100, avgDraw: 87.5, running: 200, surgeExtra: 650,
    peak: 850, needNameplate: 1764.71, recClass: 2000, inverter: 1000 });

/* ---------- Case 2: CPAP night ----------
   CPAP 60 W x 8 h = 480; WiFi 15 W x 12 h (capped) = 180;
   lights 10 W x 6 h = 60; phones 10 W x 3 h = 30. Total 750 Wh.
   Daily: 480 + 360 + 60 + 30 = 930 Wh, avg draw 38.75 W.
   No device surges, so peak = running = 95 W.
   Nameplate need 750 x 1.25 / 0.85 = 1,102.94, so the 1,500 Wh class.
   Inverter: smallest step clearing 95 W is 300 W. */
const cpapResult = runCase("CPAP night (12 h)",
  [["cpap", 1], ["wifi", 1], ["lights", 1], ["phones", 1]], 12,
  { totalWh: 750, dailyWh: 930, avgDraw: 38.75, running: 95, surgeExtra: 0,
    peak: 95, needNameplate: 1102.94, recClass: 1500, inverter: 300 });

/* CPAP verdict cross-check: a 1,000 Wh station runs a 60 W CPAP for
   floor((1000 x 0.85) / 60) = floor(14.17) = 14 hours of sleep. */
console.log("Case: CPAP verdict text");
const verdicts = api.buildVerdicts(cpapResult);
const cpapLine = verdicts.map((v) => v.text).find((t) => t.includes("hours of sleep"));
check("CPAP verdict", "verdict mentions 14 hours of sleep",
  typeof cpapLine === "string" && cpapLine.includes("roughly 14 hours of sleep"), true);

/* ---------- Case 3: well pump, high surge ----------
   Well pump: 1,000 W at 10% duty x 24 h = 2,400 Wh. Fridge: 1,800 Wh.
   Total 4,200 Wh, daily the same, avg draw 175 W.
   Running 1,000 + 150 = 1,150 W; biggest surge extra is the well pump's
   2,000 - 1,000 = 1,000 W, so peak = 2,150 W.
   Nameplate need 4,200 x 1.25 / 0.85 = 6,176.47, so the 7,200 Wh class.
   Inverter: smallest step clearing 2,150 W is 2,400 W. */
runCase("Well pump plus fridge (24 h)",
  [["well", 1], ["fridge", 1]], 24,
  { totalWh: 4200, dailyWh: 4200, avgDraw: 175, running: 1150, surgeExtra: 1000,
    peak: 2150, needNameplate: 6176.47, recClass: 7200, inverter: 2400 });

/* ---------- Case 4: fridge only, verification cross-check ----------
   Fridge alone for 24 h: 150 x 0.5 x 24 = 1,800 Wh, avg draw 75 W.
   Nameplate need 1,800 x 1.25 / 0.85 = 2,647.06, so the 3,600 Wh class.
   Runtime on a 1,000 Wh class station: (1,000 x 0.85) / 75 = 11.33 h.
   Runtime on a 1,024 Wh station: (1,024 x 0.85) / 75 = 11.61 h, matching the
   published 11 to 12 hour figure for 1,024 Wh stations running this fridge. */
const fridge = runCase("Fridge only (24 h)",
  [["fridge", 1]], 24,
  { totalWh: 1800, dailyWh: 1800, avgDraw: 75, running: 150, surgeExtra: 650,
    peak: 800, needNameplate: 2647.06, recClass: 3600, inverter: 1000 });
console.log("Case: Fridge runtime cross-check");
check("Fridge only (24 h)", "runtime on 1,000 Wh class (h)",
  (1000 * api.USABLE) / fridge.avgDraw, 11.33, 0.01);
check("Fridge only (24 h)", "runtime on 1,024 Wh station (h)",
  (1024 * api.USABLE) / fridge.avgDraw, 11.61, 0.01);

/* ---------- Case 5: field corrections (v1.1 defect 2) ----------
   Edited fields are corrected before use, and the field must show the
   corrected value so the screen matches the answer:
   run share above 100 is capped at 100, negative numbers become 0,
   a non-numeric entry becomes 0, and a fractional quantity is rounded
   to a whole number. Values that need no correction pass through
   unchanged, including fractional hours. */
console.log("Case: Field corrections");
check("Field corrections", "duty 150 capped", api.correctFieldValue("duty", 150), 100);
check("Field corrections", "duty 100 unchanged", api.correctFieldValue("duty", 100), 100);
check("Field corrections", "duty 45 unchanged", api.correctFieldValue("duty", 45), 45);
check("Field corrections", "duty -10 becomes 0", api.correctFieldValue("duty", -10), 0);
check("Field corrections", "watts -20 becomes 0", api.correctFieldValue("watts", -20), 0);
check("Field corrections", "watts non-numeric becomes 0", api.correctFieldValue("watts", NaN), 0);
check("Field corrections", "qty 1.5 rounds to 2", api.correctFieldValue("qty", 1.5), 2);
check("Field corrections", "qty 1.4 rounds to 1", api.correctFieldValue("qty", 1.4), 1);
check("Field corrections", "qty -3 becomes 0", api.correctFieldValue("qty", -3), 0);
check("Field corrections", "qty 3 unchanged", api.correctFieldValue("qty", 3), 3);
check("Field corrections", "hours -1 becomes 0", api.correctFieldValue("hours", -1), 0);
check("Field corrections", "hours 2.5 unchanged", api.correctFieldValue("hours", 2.5), 2.5);

/* ---------- Case 6: custom backup length (v1.1 defect 3) ----------
   The custom backup length field must match the result: an entry
   above the 240 hour maximum is clamped to 240, and a cleared, zero,
   negative or non-numeric entry falls back to the default 24 hours
   instead of silently keeping the previous length. Values inside
   the range pass through unchanged. */
console.log("Case: Custom backup length");
check("Custom backup length", "300 clamped to 240", api.correctDurationValue(300), 240);
check("Custom backup length", "241 clamped to 240", api.correctDurationValue(241), 240);
check("Custom backup length", "240 unchanged", api.correctDurationValue(240), 240);
check("Custom backup length", "48 unchanged", api.correctDurationValue(48), 48);
check("Custom backup length", "12 unchanged", api.correctDurationValue(12), 12);
check("Custom backup length", "0 falls back to 24", api.correctDurationValue(0), 24);
check("Custom backup length", "negative falls back to 24", api.correctDurationValue(-5), 24);
check("Custom backup length", "non-numeric falls back to 24", api.correctDurationValue(NaN), 24);
check("Custom backup length", "cleared falls back to 24", api.correctDurationValue(""), 24);

/* ---------- Case 7: hours a day cap (v1.1 defect 4) ----------
   "Hours a day" must be capped at 24 in both the field and the
   calculation: an entry above 24 is corrected to 24, so the field
   shows 24 and the energy total uses 24, not the typed value.
   Values at or below 24 pass through unchanged, including
   fractional hours. A row whose hours were set above 24 without
   going through the field correction must still be calculated
   at 24: a fridge at 100 hours a day counts the same as at 24. */
console.log("Case: Hours a day cap");
check("Hours a day cap", "hours 100 capped to 24", api.correctFieldValue("hours", 100), 24);
check("Hours a day cap", "hours 25 capped to 24", api.correctFieldValue("hours", 25), 24);
check("Hours a day cap", "hours 24 unchanged", api.correctFieldValue("hours", 24), 24);
check("Hours a day cap", "hours 8 unchanged", api.correctFieldValue("hours", 8), 8);
check("Hours a day cap", "hours 2.5 unchanged", api.correctFieldValue("hours", 2.5), 2.5);
const cappedRow = api.makeRow("fridge", 1);
cappedRow.hours = 100;
api.state.rows = [cappedRow];
api.state.durationHours = 24;
const cappedResult = api.compute();
check("Hours a day cap", "calculation totalWh at 100 hours uses 24", cappedResult.totalWh, 1800);
check("Hours a day cap", "calculation dailyWh at 100 hours uses 24", cappedResult.dailyWh, 1800);

/* ---------- Case 8: space heater verdict (v1.1 defect 5) ----------
   The heater verdict must use the heater's own settings (run share
   and hours a day, with hours capped at 24), not watts and quantity
   only, so the verdict figure cannot contradict the sizing result.
   The verdict runtime spreads the heater's daily energy over 24
   hours, exactly as the runtime table does.
   Default heater alone for 24 h: 1,500 W at 100% for 8 h a day is
   12,000 Wh a day, an average draw of 500 W. The sizing result caps
   at the 10,000 Wh class, so the verdict runtime is
   (10,000 x 0.85) / 500 = 17 hours.
   Heater at 50% run share and 4 hours a day: 1,500 x 0.5 x 4 =
   3,000 Wh a day, an average draw of 125 W. Total need is 3,000 Wh,
   nameplate 3,000 x 1.25 / 0.85 = 4,411.76, so the 5,000 Wh class,
   and the verdict runtime is (5,000 x 0.85) / 125 = 34 hours,
   shown as about 1.4 days. Watts and quantity alone would have
   quoted (5,000 x 0.85) / 1,500 = about 3 hours.
   A heater with run share or hours set to 0 draws nothing, so no
   heater verdict is quoted at all. */
console.log("Case: Space heater verdict");
const heaterDefault = api.makeRow("heater", 1);
api.state.rows = [heaterDefault];
api.state.durationHours = 24;
const heaterDefaultResult = api.compute();
check("Space heater verdict", "default heater recClass", heaterDefaultResult.recClass, 10000);
check("Space heater verdict", "default heater runtime (h)", api.heaterRuntimeHours(heaterDefault, heaterDefaultResult.recClass), 17);
const heaterDefaultLine = api.buildVerdicts(heaterDefaultResult).map((v) => v.text).find((t) => t.includes("space heater"));
check("Space heater verdict", "default verdict mentions about 17 hours",
  typeof heaterDefaultLine === "string" && heaterDefaultLine.includes("runs about 17 hours on its own"), true);
const heaterLow = api.makeRow("heater", 1);
heaterLow.duty = 50;
heaterLow.hours = 4;
api.state.rows = [heaterLow];
api.state.durationHours = 24;
const heaterLowResult = api.compute();
check("Space heater verdict", "low settings totalWh", heaterLowResult.totalWh, 3000);
check("Space heater verdict", "low settings recClass", heaterLowResult.recClass, 5000);
check("Space heater verdict", "low settings runtime (h)", api.heaterRuntimeHours(heaterLow, heaterLowResult.recClass), 34);
const heaterLowLine = api.buildVerdicts(heaterLowResult).map((v) => v.text).find((t) => t.includes("space heater"));
check("Space heater verdict", "low settings verdict mentions about 1.4 days",
  typeof heaterLowLine === "string" && heaterLowLine.includes("runs about 1.4 days on its own"), true);
const heaterCapped = api.makeRow("heater", 1);
heaterCapped.hours = 100;
check("Space heater verdict", "hours above 24 capped in verdict runtime (h)", api.heaterRuntimeHours(heaterCapped, 10000), 5.67, 0.01);
const heaterOff = api.makeRow("heater", 1);
heaterOff.duty = 0;
api.state.rows = [heaterOff];
api.state.durationHours = 24;
const heaterOffResult = api.compute();
check("Space heater verdict", "zero run share runtime is 0", api.heaterRuntimeHours(heaterOff, heaterOffResult.recClass), 0);
check("Space heater verdict", "zero run share quotes no heater verdict",
  api.buildVerdicts(heaterOffResult).some((v) => v.text.includes("space heater")), false);

/* ---------- Case 9: focus after list rebuild (v1.1 defect 6) ----------
   Toggling a device's Details or removing a device rebuilds the
   whole list, so the control that was used disappears. Focus must
   be restored after the rebuild: to the same device's toggle after
   a toggle, and after a removal to the remove button of the device
   that took the removed device's place, the previous device when
   the last one was removed, or nowhere in the list when it is
   empty (the caller then moves focus to the Add device button).
   The DOM focus calls themselves cannot run in this harness, so
   the pure selector helpers that decide the target are covered
   here. */
console.log("Case: Focus after list rebuild");
const focusRows = [{ uid: 10 }, { uid: 20 }, { uid: 30 }];
check("Focus after list rebuild", "toggle restores to same toggle",
  api.focusSelectorAfterRebuild({ kind: "toggle", uid: 20 }, focusRows), '[data-toggle="20"]');
check("Focus after list rebuild", "toggle for missing device gives no selector",
  api.focusSelectorAfterRebuild({ kind: "toggle", uid: 99 }, focusRows), null);
check("Focus after list rebuild", "field restores to same field",
  api.focusSelectorAfterRebuild({ kind: "field", uid: 10, key: "watts" }, focusRows), '[data-uid="10"][data-key="watts"]');
check("Focus after list rebuild", "removal of first goes to next device remove",
  api.focusSelectorAfterRebuild({ kind: "remove", uid: 10, index: 0 }, [{ uid: 20 }, { uid: 30 }]), '[data-remove="20"]');
check("Focus after list rebuild", "removal of middle goes to next device remove",
  api.focusSelectorAfterRebuild({ kind: "remove", uid: 20, index: 1 }, [{ uid: 10 }, { uid: 30 }]), '[data-remove="30"]');
check("Focus after list rebuild", "removal of last goes to previous device remove",
  api.focusSelectorAfterRebuild({ kind: "remove", uid: 30, index: 2 }, [{ uid: 10 }, { uid: 20 }]), '[data-remove="20"]');
check("Focus after list rebuild", "removal leaving empty list gives no selector",
  api.focusSelectorAfterRebuild({ kind: "remove", uid: 10, index: 0 }, []), null);
check("Focus after list rebuild", "target after removal at index 0",
  api.focusTargetAfterRemoval([{ uid: 20 }, { uid: 30 }], 0), 20);
check("Focus after list rebuild", "target after removal past end clamps to last",
  api.focusTargetAfterRemoval([{ uid: 10 }, { uid: 20 }], 2), 20);
check("Focus after list rebuild", "target after removal with empty list is null",
  api.focusTargetAfterRemoval([], 0), null);
check("Focus after list rebuild", "no focus info gives no selector",
  api.focusSelectorAfterRebuild(null, focusRows), null);

/* ---------- Case 10: peak and surge count only drawing devices (v1.2 defect 1) ----------
   Peak power, the start-up surge and the minimum inverter size must
   count only devices that are actually drawing. A row with quantity 0,
   run share 0, hours 0, or watts 0 contributes no running watts and
   no surge extra.
   Fridge at quantity 0 plus five LED lights for 12 h: the lights use
   10 x 6 x 5 = 300 Wh, running is 50 W, there is no surge, peak is
   50 W, and the smallest inverter step clearing 50 W is 300 W. The
   absent fridge's 650 W surge extra (800 - 150) must not appear, and
   no surge verdict may fire for it.
   A fridge alone at run share 0 or hours 0 uses 0 Wh and must show
   0 W running, peak and inverter, with no surge device. */
console.log("Case: Peak and surge count only drawing devices");
const fridgeQty0 = api.makeRow("fridge", 1);
fridgeQty0.qty = 0;
const lights5 = api.makeRow("lights", 5);
api.state.rows = [fridgeQty0, lights5];
api.state.durationHours = 12;
const qty0Result = api.compute();
check("Peak and surge", "qty 0 fridge plus lights totalWh", qty0Result.totalWh, 300);
check("Peak and surge", "qty 0 fridge plus lights running", qty0Result.running, 50);
check("Peak and surge", "qty 0 fridge plus lights surgeExtra", qty0Result.surgeExtra, 0);
check("Peak and surge", "qty 0 fridge plus lights peak", qty0Result.peak, 50);
check("Peak and surge", "qty 0 fridge plus lights inverter", qty0Result.inverter, 300);
check("Peak and surge", "qty 0 fridge gives no surge device", qty0Result.surgeDevice, null);
check("Peak and surge", "qty 0 fridge quotes no surge verdict",
  api.buildVerdicts(qty0Result).some((v) => v.text.includes("start-up surge")), false);
const fridgeDuty0 = api.makeRow("fridge", 1);
fridgeDuty0.duty = 0;
api.state.rows = [fridgeDuty0];
api.state.durationHours = 24;
const duty0Result = api.compute();
check("Peak and surge", "run share 0 fridge totalWh", duty0Result.totalWh, 0);
check("Peak and surge", "run share 0 fridge running", duty0Result.running, 0);
check("Peak and surge", "run share 0 fridge surgeExtra", duty0Result.surgeExtra, 0);
check("Peak and surge", "run share 0 fridge peak", duty0Result.peak, 0);
check("Peak and surge", "run share 0 fridge inverter", duty0Result.inverter, 0);
const fridgeHours0 = api.makeRow("fridge", 1);
fridgeHours0.hours = 0;
api.state.rows = [fridgeHours0];
api.state.durationHours = 24;
const hours0Result = api.compute();
check("Peak and surge", "hours 0 fridge totalWh", hours0Result.totalWh, 0);
check("Peak and surge", "hours 0 fridge running", hours0Result.running, 0);
check("Peak and surge", "hours 0 fridge surgeExtra", hours0Result.surgeExtra, 0);
check("Peak and surge", "hours 0 fridge peak", hours0Result.peak, 0);
check("Peak and surge", "hours 0 fridge inverter", hours0Result.inverter, 0);
const fridgeWatts0 = api.makeRow("fridge", 1);
fridgeWatts0.watts = 0;
api.state.rows = [fridgeWatts0];
api.state.durationHours = 24;
const watts0Result = api.compute();
check("Peak and surge", "watts 0 fridge running", watts0Result.running, 0);
check("Peak and surge", "watts 0 fridge peak", watts0Result.peak, 0);
check("Peak and surge", "watts 0 fridge inverter", watts0Result.inverter, 0);
/* ---------- Case 11: runtime table pick only for a real recommendation (v1.2 defect 2) ----------
   The runtime table must mark a station size as "(your size)" only
   when there is a real recommendation of that size. An empty list,
   or a list that draws nothing, has no recommendation even though
   the calculation returns the 300 Wh class internally. A bundle
   needing more than the largest class has no recommendation either:
   the answer card says "Over 10,000 Wh", so the 10,000 Wh row must
   not be marked as the pick. A normal bundle keeps its pick.
   Three space heaters: 1,500 W x 8 h x 3 = 36,000 Wh, nameplate
   36,000 x 1.25 / 0.85 = 52,941.18, above every class. */
console.log("Case: Runtime table pick only for a real recommendation");
api.state.rows = [];
api.state.durationHours = 24;
const emptyResult = api.compute();
check("Runtime table pick", "empty list totalWh", emptyResult.totalWh, 0);
check("Runtime table pick", "empty list hasRecommendation", emptyResult.hasRecommendation, false);
const zeroDrawRow = api.makeRow("fridge", 1);
zeroDrawRow.duty = 0;
api.state.rows = [zeroDrawRow];
api.state.durationHours = 24;
const zeroDrawResult = api.compute();
check("Runtime table pick", "zero draw totalWh", zeroDrawResult.totalWh, 0);
check("Runtime table pick", "zero draw hasRecommendation", zeroDrawResult.hasRecommendation, false);
const overResult = runCase("Three space heaters over maximum (24 h)",
  [["heater", 3]], 24,
  { totalWh: 36000, needNameplate: 52941.18, recClass: 10000, overMax: true });
check("Runtime table pick", "over maximum hasRecommendation", overResult.hasRecommendation, false);
const normalResult = runCase("Fridge only has a recommendation (24 h)",
  [["fridge", 1]], 24,
  { totalWh: 1800, recClass: 3600, overMax: false });
check("Runtime table pick", "normal bundle hasRecommendation", normalResult.hasRecommendation, true);

/* ---------- Case 12: CPAP verdict uses its own settings (v1.2 defect 3) ----------
   The CPAP verdict must use the CPAP's own settings (watts, count,
   run share, and hours a day), not watts and quantity only, and must
   not fire when the CPAP draws nothing, even if another row in the
   list is drawing.
   Default CPAP: 60 W at 100% run share, one unit, so a 1,000 Wh
   station runs it for (1,000 x 0.85) / 60 = 14.17 hours of sleep,
   quoted as roughly 14 hours.
   CPAP at 50% run share: draw is 30 W, so (1,000 x 0.85) / 30 =
   28.33 hours, quoted as roughly 28 hours. Watts and quantity alone
   would still have quoted 14 hours.
   A CPAP with watts, run share, hours, or count set to 0 draws
   nothing, so its sleep figure is 0 and no CPAP verdict is quoted,
   even alongside a WiFi row that is drawing (the old code divided
   by the CPAP's zero watts and quoted Infinity hours). */
console.log("Case: CPAP verdict uses its own settings");
const cpapDefault = api.makeRow("cpap", 1);
check("CPAP verdict settings", "default CPAP sleep hours", api.cpapSleepHours(cpapDefault), 14.17, 0.01);
const cpapHalf = api.makeRow("cpap", 1);
cpapHalf.duty = 50;
check("CPAP verdict settings", "50 percent run share sleep hours", api.cpapSleepHours(cpapHalf), 28.33, 0.01);
api.state.rows = [cpapHalf, api.makeRow("wifi", 1)];
api.state.durationHours = 12;
const cpapHalfResult = api.compute();
const cpapHalfLine = api.buildVerdicts(cpapHalfResult).map((v) => v.text).find((t) => t.includes("hours of sleep"));
check("CPAP verdict settings", "50 percent run share verdict mentions roughly 28 hours",
  typeof cpapHalfLine === "string" && cpapHalfLine.includes("roughly 28 hours of sleep"), true);
const cpapWatts0 = api.makeRow("cpap", 1);
cpapWatts0.watts = 0;
check("CPAP verdict settings", "watts 0 sleep hours is 0", api.cpapSleepHours(cpapWatts0), 0);
api.state.rows = [cpapWatts0, api.makeRow("wifi", 1)];
api.state.durationHours = 12;
const cpapWatts0Result = api.compute();
check("CPAP verdict settings", "watts 0 quotes no CPAP verdict",
  api.buildVerdicts(cpapWatts0Result).some((v) => v.text.includes("hours of sleep")), false);
const cpapDuty0 = api.makeRow("cpap", 1);
cpapDuty0.duty = 0;
check("CPAP verdict settings", "run share 0 sleep hours is 0", api.cpapSleepHours(cpapDuty0), 0);
api.state.rows = [cpapDuty0, api.makeRow("wifi", 1)];
api.state.durationHours = 12;
const cpapDuty0Result = api.compute();
check("CPAP verdict settings", "run share 0 quotes no CPAP verdict",
  api.buildVerdicts(cpapDuty0Result).some((v) => v.text.includes("hours of sleep")), false);
const cpapHours0 = api.makeRow("cpap", 1);
cpapHours0.hours = 0;
check("CPAP verdict settings", "hours 0 sleep hours is 0", api.cpapSleepHours(cpapHours0), 0);
const cpapQty0 = api.makeRow("cpap", 1);
cpapQty0.qty = 0;
check("CPAP verdict settings", "count 0 sleep hours is 0", api.cpapSleepHours(cpapQty0), 0);

console.log(failures === 0 ? "\nAll checks passed." : "\n" + failures + " check(s) FAILED.");
process.exit(failures === 0 ? 0 : 1);
