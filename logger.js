// Reading logger files and turning pressure into water depth. No page code here, so it also runs in Node.
(function (root) {
  "use strict";

  // metres of fresh water (1000 kg/m3, g = 9.80665) in one unit
  const METRES = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254,
    kpa: 0.1019716, mbar: 0.01019716, hpa: 0.01019716, bar: 10.19716, psi: 0.7030696, mmhg: 0.01359510, inhg: 0.3453155 };
  const AIR_UNITS = ["kpa", "mbar", "hpa", "bar", "psi", "mmhg", "inhg"];
  const unitKey = (u) => (u || "").toLowerCase().replace(/h2o|[^a-z]/g, "");

  function decode(bytes) {   // logger software saves in Windows encoding
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { return new TextDecoder("windows-1252").decode(bytes); }
  }

  // ---------------------------------------------------------------- reading
  const unescapeXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();

  function readXle(text) {
    const tag = (name, src = text) => { const m = src.match(new RegExp(`<${name}>([^<]*)</${name}>`, "i")); return m ? unescapeXml(m[1]) : ""; };
    const channels = [];
    for (let n = 1; ; n++) {
      const m = text.match(new RegExp(`<Ch${n}_data_header>([\\s\\S]*?)</Ch${n}_data_header>`, "i"));
      if (!m) break;
      channels.push({ name: tag("Identification", m[1]), unit: tag("Unit", m[1]) });
    }
    const dates = [], clocks = [], ms = [], rows = [];
    for (const m of text.matchAll(/<Log\b[^>]*>([\s\S]*?)<\/Log>/gi)) {
      dates.push(tag("Date", m[1])); clocks.push(tag("Time", m[1])); ms.push(tag("ms", m[1]));
      rows.push(channels.map((_, i) => tag(`ch${i + 1}`, m[1])));
    }
    return { serial: tag("Serial_number"), location: tag("Location"), channels, dates, clocks, ms, rows };
  }

  function splitLine(line, sep) {
    const out = []; let cell = "", quoted = false;
    for (const c of line) {
      if (c === '"') quoted = !quoted;
      else if (c === sep && !quoted) { out.push(cell.trim()); cell = ""; }
      else cell += c;
    }
    out.push(cell.trim());
    return out;
  }

  function readCsv(text) {
    const lines = text.split(/\r\n|\r|\n/);
    const start = lines.findIndex((l) => /^"?date"?\s*[,;]\s*"?time/i.test(l.trim()));
    if (start < 0) throw new Error("This is not a Solinst CSV or XLE file");
    const sep = lines[start].includes(";") ? ";" : ",";
    const cols = splitLine(lines[start], sep);
    const first = (cols[2] || "").toLowerCase() === "ms" ? 3 : 2;
    const names = cols.slice(first).filter(Boolean);
    const head = lines.slice(0, start).map((l) => l.trim().replace(/[,;]+$/, "").trim());
    const info = (key) => {
      const i = head.findIndex((l) => l.toLowerCase() === key + ":"), v = i < 0 ? "" : head[i + 1] || "";
      return v.endsWith(":") || names.includes(v) ? "" : v;
    };
    const channels = names.map((name) => {
      for (let i = head.indexOf(name) + 1; i > 0 && i < head.length && !names.includes(head[i]); i++) {
        const m = head[i].match(/^UNIT:\s*(.*)$/i);
        if (m) return { name, unit: m[1] };
      }
      return { name, unit: "" };
    });
    const dates = [], clocks = [], ms = [], rows = [];
    for (const line of lines.slice(start + 1)) {
      const r = splitLine(line, sep);
      if (r.length < 3 || !r[0]) continue;
      dates.push(r[0]); clocks.push(r[1]); ms.push(first === 3 ? r[2] : "0");
      rows.push(r.slice(first, first + names.length).map((v) => (sep === ";" ? v.replace(",", ".") : v)));
    }
    return { serial: info("serial_number"), location: info("location"), channels, dates, clocks, ms, rows };
  }

  // Logger clock as milliseconds, without any time zone.
  function readTimes(dates, clocks, ms) {
    const parts = dates.map((d) => d.split(/[\/.\-]/).map(Number));
    const clock = clocks.map((c) => {
      const m = c.match(/^(\d+):(\d+)(?::(\d+)(?:[.,](\d+))?)?\s*([ap]m)?$/i);
      if (!m) throw new Error(`Cannot read the time "${c}"`);
      let h = +m[1];
      if (m[5]) h = (h % 12) + (/p/i.test(m[5]) ? 12 : 0);
      return ((h * 60 + +m[2]) * 60 + +(m[3] || 0)) * 1000;
    });
    const build = (y, m, d) => parts.map((p, i) => {
      const t = Date.UTC(p[y], p[m] - 1, p[d]);
      return p[m] >= 1 && p[m] <= 12 && new Date(t).getUTCDate() === p[d] ? t + clock[i] + (+ms[i] || 0) : NaN;
    });
    if (parts[0][0] > 31) return build(0, 1, 2);
    // 06/03 can be 3 June or 6 March: the right reading has no impossible dates and the shortest record
    const span = (t) => (t.some(Number.isNaN) ? Infinity : t.reduce((s, v, i) => (i ? s + Math.abs(v - t[i - 1]) : 0), 0));
    const us = build(2, 0, 1), eu = build(2, 1, 0);
    if (span(us) === Infinity && span(eu) === Infinity) throw new Error(`Cannot read the date "${dates[0]}"`);
    return span(eu) < span(us) ? eu : us;
  }

  function read(text, name = "") {
    const f = /<Body_xle|<Log\b/i.test(text) ? readXle(text) : readCsv(text);
    if (!f.rows.length) throw new Error("No records in this file");
    const column = (test) => {
      const i = f.channels.findIndex((c) => test.test(c.name));
      return i < 0 ? null : { name: f.channels[i].name, unit: f.channels[i].unit, v: f.rows.map((r) => (r[i] === "" || r[i] == null ? NaN : Number(r[i]))) };
    };
    const level = column(/level|press|depth/i), temperature = column(/temp/i), conductivity = column(/^(spec|con)/i);
    if (!level) throw new Error("No level channel in this file");
    const unit = unitKey(level.unit);
    if (!METRES[unit]) throw new Error(`Unknown level unit "${level.unit}"`);
    const times = readTimes(f.dates, f.clocks, f.ms);
    if (temperature && /f/i.test(temperature.unit)) temperature.v = temperature.v.map((t) => ((t - 32) * 5) / 9);
    if (conductivity && /^m/.test(conductivity.unit.trim())) conductivity.v = conductivity.v.map((c) => c * 1000);   // mS/cm -> uS/cm
    const isAir = !conductivity && (/baro/i.test(name + " " + f.location) || AIR_UNITS.includes(unit));
    return { name, serial: f.serial, location: f.location, times, level: level.v, unit, unitName: level.unit,
      metres: level.v.map((v) => v * METRES[unit]), temperature: temperature && temperature.v,
      conductivity: conductivity && conductivity.v, specific: !!conductivity && /spec/i.test(conductivity.name), isAir };
  }

  // ---------------------------------------------------------------- salinity and density
  // Practical salinity PSS-78 with the Hill et al. (1986) extension below 2, and EOS-80 density at the surface
  const A = [0.0080, -0.1692, 25.3851, 14.0941, -7.0261, 2.7081], B = [0.0005, -0.0056, -0.0066, -0.0375, 0.0636, -0.0144];
  const C = [0.6766097, 2.00564e-2, 1.104259e-4, -6.9698e-7, 1.0031e-9];
  const poly = (c, x) => c.reduceRight((s, k) => s * x + k, 0);

  function salinity(microS, celsius, specific = false) {   // conductivity in uS/cm at the water temperature, or at 25 C if specific
    const t = 1.00024 * (specific ? 25 : celsius), R = microS / 1000 / 42.914 / poly(C, t);
    if (!(R > 0) || !(t > -2 && t < 45)) return NaN;
    const f = (t - 15) / (1 + 0.0162 * (t - 15)), r = Math.sqrt(R);
    let S = poly(A, r) + f * poly(B, r);
    if (S < 2) { const x = 400 * R, y = 100 * R; S -= A[0] / (1 + 1.5 * x + x * x) + (B[0] * f) / (1 + Math.sqrt(y) + y + y ** 1.5); }
    return S > 50 ? NaN : Math.max(S, 0);
  }

  function density(S, t) {
    return poly([999.842594, 6.793952e-2, -9.095290e-3, 1.001685e-4, -1.120083e-6, 6.536332e-9], t)
      + S * poly([0.824493, -4.0899e-3, 7.6438e-5, -8.2467e-7, 5.3875e-9], t)
      + S ** 1.5 * poly([-5.72466e-3, 1.0227e-4, -1.6546e-6], t) + 4.8314e-4 * S * S;
  }

  // ---------------------------------------------------------------- calculation
  // Linear interpolation; no value outside the record or inside a long gap.
  function interpolate(x, y, at, maxGap = Infinity) {
    const k = x.map((_, i) => i).filter((i) => Number.isFinite(y[i])).sort((a, b) => x[a] - x[b]);
    let j = 0;
    return at.map((t) => {
      if (!k.length || t < x[k[0]] || t > x[k[k.length - 1]]) return NaN;
      if (x[k[j]] > t) j = 0;
      while (j < k.length - 2 && x[k[j + 1]] < t) j++;
      if (k.length === 1) return y[k[0]];
      const a = k[j], b = k[j + 1];
      if (t === x[a]) return y[a];
      if (t === x[b]) return y[b];
      return x[b] - x[a] > maxGap ? NaN : y[a] + ((y[b] - y[a]) * (t - x[a])) / (x[b] - x[a]);
    });
  }

  function fill(v, otherwise) {   // gaps from the neighbours, for the density only
    const x = v.map((_, i) => i), k = x.filter((i) => Number.isFinite(v[i]));
    if (!k.length) return v.map(() => otherwise);
    const mid = interpolate(x, v, x);
    return mid.map((m, i) => (Number.isFinite(m) ? m : i < k[0] ? v[k[0]] : v[k[k.length - 1]]));
  }

  const median = (v) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };

  function waterDepth(water, air, { salt = true } = {}) {
    const step = median(air.times.slice(1).map((t, i) => t - air.times[i]));
    const airM = interpolate(air.times, air.metres, water.times, Math.max(3 * step, 3 * 3600e3));
    const sal = water.conductivity && water.temperature && water.conductivity.map((c, i) => salinity(c, water.temperature[i], water.specific));
    let depth = water.metres.map((m, i) => m - airM[i]);
    if (salt && sal) {
      const S = fill(sal, 0), T = fill(water.temperature.map((t) => (t > -2 && t < 45 ? t : NaN)), 25);
      depth = depth.map((d, i) => (d * 1000) / density(S[i], T[i]));
    }
    return { depth, salinity: sal || null, airKpa: airM.map((m) => m / METRES.kpa) };
  }

  const api = { METRES, decode, read, waterDepth, salinity, density, interpolate, median };
  if (typeof module !== "undefined") module.exports = api; else root.Logger = api;
})(globalThis);
