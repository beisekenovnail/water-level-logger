"use strict";
const $ = (id) => document.getElementById(id);
const files = [];          // what Logger.read returns, plus .isAir from the select
let active = null;         // the water logger on screen
let zoom = null;           // [from, to] in ms, or null for the whole record
let shown = null;          // what is on the charts and goes to the CSV

const UNITS = { m: [1, 3], cm: [100, 1], ft: [1 / 0.3048, 3] };   // per metre, decimals
const KINDS = { depth: "Water above the sensor", elevation: "Water elevation", below: "Depth to water" };
const pad = (n) => String(n).padStart(2, "0");
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const day = (t, year) => { const d = new Date(t); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? " " + d.getUTCFullYear() : ""}`; };
const stamp = (t) => new Date(t).toISOString().slice(0, 19).replace("T", " ");
const period = (a, b) => `${day(a, new Date(a).getUTCFullYear() !== new Date(b).getUTCFullYear())} – ${day(b, true)}`;

// ---------------------------------------------------------------- files
async function add(list) {
  $("errors").replaceChildren();
  for (const f of list) {
    try {
      const d = Logger.read(Logger.decode(await f.arrayBuffer()), f.name);
      const old = files.findIndex((x) => x.name === d.name);
      if (old >= 0) files.splice(old, 1, d); else files.push(d);
      if (active && active.name === d.name) active = d;
    } catch (e) {
      const li = document.createElement("li");
      li.textContent = `${f.name}: ${e.message}`;
      $("errors").append(li);
    }
  }
  zoom = null;
  render();
}

function chips() {
  $("chips").replaceChildren(...files.map((f) => {
    const li = document.createElement("li");
    li.className = f.isAir ? "air" : "water" + (f === active ? " on" : "");
    const name = document.createElement("span"), info = document.createElement("small"), role = document.createElement("select"), del = document.createElement("button");
    name.textContent = f.location || f.name;
    name.title = f.name;
    info.textContent = period(f.times[0], f.times[f.times.length - 1]);
    role.append(new Option("water", "water"), new Option("air", "air"));
    role.value = f.isAir ? "air" : "water";
    role.ariaLabel = "What this logger measured";
    role.onchange = () => { f.isAir = role.value === "air"; zoom = null; render(); };
    del.textContent = "×";
    del.ariaLabel = `Remove ${f.name}`;
    del.onclick = (e) => { e.stopPropagation(); files.splice(files.indexOf(f), 1); zoom = null; render(); };
    if (!f.isAir) li.onclick = (e) => { if (e.target !== role && f !== active) { active = f; zoom = null; render(); } };
    li.append(name, info, role, del);
    return li;
  }));
}

// ---------------------------------------------------------------- calculation
const overlap = (a, b) => Math.min(a.times[a.times.length - 1], b.times[b.times.length - 1]) - Math.max(a.times[0], b.times[0]);

function compute() {
  const air = files.filter((f) => f.isAir).sort((a, b) => overlap(b, active) - overlap(a, active))[0];
  const [scale, digits] = UNITS[$("units").value], unit = $("units").value, kind = $("kind").value;
  const t = active.times, series = [];
  let note = "";

  if (!air || overlap(air, active) < 0) {
    note = air ? "The barometer file does not cover these dates, so this is still water plus air." : "Add the barometer file to get water depth. Until then this is water plus air.";
    series.push({ key: `water_plus_air_${unit}`, title: `Water plus air, ${unit}`, v: active.metres.map((m) => m * scale), digits });
    if (active.conductivity && active.temperature) series.push({ key: "salinity_ppt", title: "Salinity, ppt", v: active.conductivity.map((c, i) => Logger.salinity(c, active.temperature[i], active.specific)), digits: 2 });
  } else {
    const r = Logger.waterDepth(active, air, { salt: $("salt").checked });
    const covered = r.depth.filter(Number.isFinite).length / t.length;
    if (covered < 0.999) note = `The barometer covers ${Math.floor(covered * 100)}% of the records. `;
    let depth = r.depth.map((d) => d * scale), title = KINDS.depth, key = "water_depth";
    if (kind !== "depth") {
      const value = $("value").valueAsNumber, at = Date.parse($("when").value + "Z"), h0 = Logger.interpolate(t, depth, [at])[0];
      if (Number.isFinite(value) && Number.isFinite(h0)) {
        depth = depth.map((h) => (kind === "elevation" ? value + h - h0 : value + h0 - h));
        title = KINDS[kind]; key = kind === "elevation" ? "water_elevation" : "depth_to_water";
      } else note += Number.isFinite(value) ? "There is no water depth at that time." : "Type one level you measured by hand and its time.";
    }
    series.push({ key: `${key}_${unit}`, title: `${title}, ${unit}`, v: depth, digits, flip: key === "depth_to_water" });
    if (r.salinity) series.push({ key: "salinity_ppt", title: "Salinity, ppt", v: r.salinity, digits: 2 });
    series.push({ key: "air_pressure_kPa", title: "Air pressure, kPa", v: r.airKpa, digits: 2, air: true });
  }
  shown = { t, series, note };
}

// ---------------------------------------------------------------- charts
function ticks(lo, hi, n) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return { out, digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) };
}

function timeTicks(a, b, n) {
  const H = 3600e3, D = 24 * H, steps = [H, 3 * H, 6 * H, 12 * H, D, 2 * D, 5 * D, 7 * D, 14 * D];
  const step = steps.find((s) => (b - a) / s <= n);
  const out = [];
  if (step) { for (let t = Math.ceil(a / step) * step; t <= b; t += step) out.push(t); return out.map((t) => [t, step < D ? (t % D ? `${pad(new Date(t).getUTCHours())}:00` : day(t)) : day(t)]); }
  const months = (b - a) / (30.4 * D), every = [1, 2, 3, 6, 12, 24].find((k) => months / k <= n) || 60, d = new Date(a);
  for (let y = d.getUTCFullYear(), m = 0; Date.UTC(y, m, 1) <= b; m += every) { const t = Date.UTC(y, m, 1); if (t >= a) { const u = new Date(t); out.push([t, MONTHS[u.getUTCMonth()] + (u.getUTCMonth() ? "" : " " + u.getUTCFullYear())]); } }
  return out;
}

const svg = (name, attrs, parent) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.append(e);
  return e;
};

function draw() {
  const box = $("charts"), W = box.clientWidth || 840, L = 48, R = 6;
  const { t, series } = shown, [a, b] = zoom || [t[0], t[t.length - 1]];
  const x = (v) => L + ((v - a) / (b - a || 1)) * (W - L - R);
  const inside = t.map((v, i) => i).filter((i) => t[i] >= a && t[i] <= b);
  const plots = [];
  box.replaceChildren();

  series.forEach((s, n) => {
    const H = n ? 104 : 220, top = 10, bottom = n === series.length - 1 ? 24 : 8, h = H - top - bottom;
    const fig = document.createElement("figure"), cap = document.createElement("figcaption"), name = document.createElement("strong"), read = document.createElement("span");
    name.textContent = s.title;
    cap.append(name, read); fig.append(cap); box.append(fig);
    const g = svg("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": s.title }, fig);

    // a few wild readings must not flatten the rest of the record
    const sorted = inside.map((i) => s.v[i]).filter(Number.isFinite).sort((p, q) => p - q);
    if (!sorted.length) { svg("text", { x: L, y: 40 }, g).textContent = "no values"; return; }
    const q = (p) => sorted[Math.round(p * (sorted.length - 1))];
    let lo = q(0.002), hi = q(0.998);
    const room = (hi - lo || Math.abs(hi) * 0.1 || 1) * 0.08;
    lo = Math.max(lo - room, sorted[0] - room); hi = Math.min(hi + room, sorted[sorted.length - 1] + room);
    const y = (v) => top + (s.flip ? (v - lo) / (hi - lo) : 1 - (v - lo) / (hi - lo)) * h;

    const k = ticks(lo, hi, n ? 3 : 7);
    for (const v of k.out) { svg("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }, g); svg("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, g).textContent = v.toFixed(k.digits); }
    if (n === series.length - 1) for (const [v, label] of timeTicks(a, b, W / 90)) svg("text", { x: Math.min(x(v), W - 18), y: H - 6, "text-anchor": "middle" }, g).textContent = label;

    // at most the first, lowest, highest and last value in each pixel column
    let d = "", pen = false, col = null;
    const flush = () => { if (!col) return; for (const [px, v] of [...new Set([col.first, col.min, col.max, col.last])].sort((p, r) => p[2] - r[2])) { d += `${pen ? "L" : "M"}${px.toFixed(1)} ${y(v).toFixed(1)}`; pen = true; } col = null; };
    for (const i of inside) {
      const v = s.v[i];
      if (!Number.isFinite(v)) { flush(); pen = false; continue; }
      const p = [x(t[i]), v, i], c = Math.round(p[0]);
      if (col && col.c !== c) flush();
      if (!col) col = { c, first: p, min: p, max: p, last: p };
      if (v < col.min[1]) col.min = p;
      if (v > col.max[1]) col.max = p;
      col.last = p;
    }
    flush();
    const id = `clip${n}`, clip = svg("clipPath", { id }, g);
    svg("rect", { x: L, y: 0, width: W - L - R, height: H - bottom + 2 }, clip);
    svg("path", { class: "data" + (s.air ? " air" : ""), d, "clip-path": `url(#${id})` }, g);
    const cross = svg("line", { class: "cross", y1: top, y2: top + h, visibility: "hidden" }, g), dot = svg("circle", { class: "dot" + (s.air ? " air" : ""), r: 4, visibility: "hidden" }, g);
    const pick = svg("rect", { class: "pick", y: top, height: h, visibility: "hidden" }, g);
    plots.push({ s, g, y, read, cross, dot, pick, lo, hi });
  });

  // one pointer for all charts: move to read, drag to zoom
  let from = null;
  const at = (e) => { const r = e.currentTarget.getBoundingClientRect(); return Math.min(W - R, Math.max(L, ((e.clientX - r.left) / r.width) * W)); };
  const hide = () => plots.forEach((p) => { p.cross.setAttribute("visibility", "hidden"); p.dot.setAttribute("visibility", "hidden"); p.read.textContent = ""; });
  const move = (e) => {
    const px = at(e), time = a + ((px - L) / (W - L - R)) * (b - a);
    let i = inside.reduce((best, j) => (Math.abs(t[j] - time) < Math.abs(t[best] - time) ? j : best), inside[0]);
    plots.forEach((p, n) => {
      const v = p.s.v[i], ok = Number.isFinite(v);
      p.cross.setAttribute("x1", x(t[i])); p.cross.setAttribute("x2", x(t[i])); p.cross.setAttribute("visibility", "visible");
      p.dot.setAttribute("visibility", ok && v >= p.lo && v <= p.hi ? "visible" : "hidden");
      if (ok) { p.dot.setAttribute("cx", x(t[i])); p.dot.setAttribute("cy", p.y(v)); }
      p.read.textContent = `${ok ? v.toFixed(p.s.digits) : "no value"}${n ? "" : "  ·  " + stamp(t[i]).slice(0, 16)}`;
      if (from !== null) { p.pick.setAttribute("x", Math.min(from, px)); p.pick.setAttribute("width", Math.abs(px - from)); p.pick.setAttribute("visibility", "visible"); }
    });
  };
  for (const p of plots) {
    p.g.onpointermove = move;
    p.g.onpointerleave = () => { if (from === null) hide(); };
    p.g.onpointerdown = (e) => { if (e.pointerType === "mouse") { from = at(e); p.g.setPointerCapture(e.pointerId); } };
    p.g.onpointerup = (e) => {
      if (from === null) return;
      const to = at(e), ends = [from, to].sort((m, n) => m - n).map((px) => a + ((px - L) / (W - L - R)) * (b - a));
      from = null;
      if (Math.abs(ends[1] - ends[0]) > (b - a) * 0.01 && t.filter((v) => v >= ends[0] && v <= ends[1]).length > 2) { zoom = ends; draw(); }
      else plots.forEach((q) => q.pick.setAttribute("visibility", "hidden"));
    };
  }
  $("period").textContent = `${inside.length.toLocaleString("en")} records, ${period(t[inside[0]], t[inside[inside.length - 1]])}`;
  $("reset").hidden = !zoom;
  $("hint").hidden = !!zoom;
}

// ---------------------------------------------------------------- page
function render() {
  if (!files.includes(active) || active.isAir) active = files.find((f) => !f.isAir) || null;
  document.body.classList.toggle("loaded", files.length > 0);
  chips();
  $("result").hidden = !active;
  if (!active) return;
  $("saltbox").hidden = !(active.conductivity && active.temperature);
  $("known").hidden = $("kind").value === "depth";
  const first = new Date(active.times[0]).toISOString().slice(0, 16), last = new Date(active.times[active.times.length - 1]).toISOString().slice(0, 16);
  if (!$("when").value || $("when").value < first || $("when").value > last) $("when").value = first;
  compute();
  $("note").textContent = shown.note;
  draw();
}

function csv() {
  const [a, b] = zoom || [-Infinity, Infinity], { t, series } = shown;
  const extra = active.temperature ? [{ key: "temperature_C", v: active.temperature, digits: 3 }] : [];
  if (active.conductivity) extra.push({ key: active.specific ? "specific_conductance_uS_cm" : "conductivity_uS_cm", v: active.conductivity, digits: 1 });
  const cols = [...series.map((s) => ({ ...s, digits: s.digits + 1 })), ...extra];
  const rows = t.map((v, i) => i).filter((i) => t[i] >= a && t[i] <= b)
    .map((i) => [stamp(t[i]), ...cols.map((c) => (Number.isFinite(c.v[i]) ? c.v[i].toFixed(c.digits) : ""))].join(","));
  return [["datetime", ...cols.map((c) => c.key)].join(","), ...rows].join("\n") + "\n";
}

$("files").onchange = (e) => { add([...e.target.files]); e.target.value = ""; };
$("example").onclick = async () => add(await Promise.all(["creek.xle", "barometer.csv"].map(async (n) => new File([await (await fetch("example/" + n)).arrayBuffer()], n))));
$("save").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv()], { type: "text/csv" }));
  a.download = active.name.replace(/\.[^.]+$/, "") + "_water_level.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("reset").onclick = () => { zoom = null; draw(); };
for (const id of ["units", "salt", "kind", "value", "when"]) $(id).oninput = render;
addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("over"); });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("drop").classList.remove("over"); });
addEventListener("drop", (e) => { e.preventDefault(); $("drop").classList.remove("over"); add([...e.dataTransfer.files]); });
let wait; addEventListener("resize", () => { clearTimeout(wait); wait = setTimeout(() => shown && active && draw(), 100); });
