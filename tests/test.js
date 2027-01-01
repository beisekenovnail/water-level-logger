const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const L = require("../logger.js");
const near = (a, b, e) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const example = (n) => L.read(L.decode(fs.readFileSync(path.join(__dirname, "../example", n))), n);
const csv = (rows, { unit = "m", sep = ",", name = "LEVEL" } = {}) =>
  L.read(["Serial_number:", "123", "Project ID:", "Location:", "Well 1", name, `UNIT: ${unit}`, "TEMPERATURE", "UNIT: °C", ["Date", "Time", "ms", name, "TEMPERATURE"].join(sep), ...rows].join("\r\n"));

test("UNESCO check values for salinity and density", () => {
  near(L.salinity(42914, 15 / 1.00024), 35, 1e-6);
  near(L.density(0, 5), 999.96675, 1e-4);
  near(L.density(35, 5), 1027.67547, 1e-4);
  near(L.density(35, 25), 1023.34306, 1e-4);
});

test("specific conductance at 25 C gives the same salinity at any temperature", () => {
  assert.equal(L.salinity(30000, 10, true), L.salinity(30000, 30, true));
  near(L.salinity(30000, 25 , true), L.salinity(30000, 25), 1e-9);
});

test("depth is the logger minus the barometer, in any unit", () => {
  const rows = (v) => [`6/3/2026,00:00:00,0,${v},20`, `6/3/2026,01:00:00,0,${v},20`];
  const air = csv(rows(101.325), { unit: "kPa" });
  assert.equal(air.isAir, true);
  for (const [unit, v] of [["m", 11.3323], ["cm", 1133.23], ["ft", 37.1795], ["psi", 16.1183], ["kPa", 111.1319]]) {
    const r = L.waterDepth(csv(rows(v), { unit }), air);
    near(r.depth[1], 1, 2e-4);
    near(r.airKpa[1], 101.325, 1e-9);
  }
});

test("dates: month first, day first, year first, AM/PM", () => {
  const t = (rows) => csv(rows).times.map((v) => new Date(v).toISOString().slice(0, 16));
  assert.deepEqual(t(["6/3/2026,11:00:00 PM,0,1,1", "6/4/2026,12:30:00 AM,0,1,1"]), ["2026-06-03T23:00", "2026-06-04T00:30"]);
  assert.deepEqual(t(["3/6/2026,23:00:00,0,1,1", "4/6/2026,00:00:00,0,1,1"]), ["2026-06-03T23:00", "2026-06-04T00:00"]);
  assert.deepEqual(t(["2026/06/03,23:00:00,0,1,1", "2026/06/04,00:00:00,0,1,1"]), ["2026-06-03T23:00", "2026-06-04T00:00"]);
});

test("semicolons with decimal commas", () => assert.deepEqual(csv(["03.06.2026;00:00:00;0;10,5;20,1", "14.06.2026;00:00:00;0;10,7;20,2"], { sep: ";" }).level, [10.5, 10.7]));

test("no depth outside the barometer record or inside a long gap", () => {
  const H = 3600e3, v = L.interpolate([0, H, 10 * H], [1, 2, 3], [-1, 0, H / 2, 5 * H, 10 * H, 11 * H], 3 * H);
  assert.deepEqual(v, [NaN, 1, 1.5, NaN, 3, NaN]);
});

test("example: XLE logger and CSV barometer", () => {
  const water = example("creek.xle"), air = example("barometer.csv");
  assert.deepEqual([water.isAir, air.isAir, water.location, water.times.length], [false, true, "Creek", 1441]);
  const r = L.waterDepth(water, air);
  assert.ok(r.depth.every((d) => d > 0 && d < 2) && r.salinity.every((s) => s > 0 && s < 30));
});

test("clear errors", () => {
  assert.throws(() => L.read("a,b\n1,2"), /not a Solinst/);
  assert.throws(() => csv(["6/3/2026,00:00:00,0,1,1"], { unit: "furlong" }), /Unknown level unit/);
});
