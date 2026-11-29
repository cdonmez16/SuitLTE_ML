/* GeoAI-LTE Explorer – browser engine v2 (project-based port of geoai_toolbox):
   fuzzy standardisation, weighted aggregation, feasibility gate, domain mask, Table-3 classes,
   hotspot regions, scenario transitions and dynamics, Dirichlet weight Monte Carlo, dual priority.
   A *project* = {title, grid, scenarios:[{id,label,period}], library:{objectives,factors,crm}, layers:{"factor|scenario": layer}}
   where 'baseline' is the reference scenario and "factor|static" layers are used for every scenario. */
(function (root) {
  "use strict";
  const BREAKS = [1 / 9, 3 / 9, 5 / 9, 7 / 9];
  const CLASSES = ["Not prioritised", "Low", "Moderate", "High", "Very high"];

  function b64(s) {
    if (typeof atob === "function") { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
    return new Uint8Array(Buffer.from(s, "base64"));
  }
  function decodeLayer(e) {
    if (e instanceof Float32Array || e instanceof Float64Array) return e;
    if (e.f32) { const u = b64(e.f32); return new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4); }
    const q = b64(e.b64), out = new Float32Array(q.length);
    for (let i = 0; i < q.length; i++) out[i] = q[i] === 255 ? NaN : e.kind === "cat" ? e.codes[q[i]] : e.lo + (q[i] / 254) * (e.hi - e.lo + 1e-12);
    return out;
  }
  function encodeLayer(arr) {      // lossless float32 base64 (used for project export)
    const u = new Uint8Array(new Float32Array(arr).buffer); let s = "";
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return { f32: typeof btoa === "function" ? btoa(s) : Buffer.from(u).toString("base64") };
  }
  const clip01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  function member(x, spec) {
    if (!(x === x) || !spec) return NaN;
    const p = spec.params || [];
    switch (spec.type) {
      case "linear_increasing": return clip01((x - p[0]) / (p[1] - p[0]));
      case "linear_decreasing": return 1 - clip01((x - p[0]) / (p[1] - p[0]));
      case "sigmoid_increasing": return 1 / (1 + Math.exp(-(x - p[0]) / p[1]));
      case "sigmoid_decreasing": return 1 - 1 / (1 + Math.exp(-(x - p[0]) / p[1]));
      case "trapezoidal": {
        const up = p[1] > p[0] ? (x - p[0]) / Math.max(p[1] - p[0], 1e-12) : 1;
        const dn = p[3] > p[2] ? (p[3] - x) / Math.max(p[3] - p[2], 1e-12) : 1;
        return clip01(Math.min(up, dn));
      }
      case "gaussian": return Math.exp(-0.5 * ((x - p[0]) / p[1]) ** 2);
      case "categorical": { const sc = spec.scale || 1; const v = spec.scores[String(Math.round(x))]; return v === undefined ? (spec.default || 0) : v / sc; }
      default: return clip01(x);
    }
  }

  function Engine(project) { this.load(project); }
  Engine.prototype.load = function (project) {
    this.p = project; this.lib = project.library; this.g = project.grid; this.n = project.grid.nrows * project.grid.ncols; this.cache = {};
  };
  Engine.prototype.scenarioIds = function () { return this.p.scenarios.map((s) => s.id); };
  Engine.prototype.label = function (id) { const s = this.p.scenarios.find((x) => x.id === id); return s ? s.label || id : id; };
  Engine.prototype.src = function (f) { return (this.lib.factors[f] && this.lib.factors[f].derived_from) || f; };
  Engine.prototype.hasLayer = function (f, sc) { const s = this.src(f); return !!(this.p.layers[s + "|" + (sc || "baseline")] || this.p.layers[s + "|static"]); };
  Engine.prototype.isDynamic = function (f) { const s = this.src(f); return Object.keys(this.p.layers).some((k) => k.startsWith(s + "|") && !k.endsWith("|static")); };
  Engine.prototype.raw = function (f, sc) {
    const s = this.src(f); let key = s + "|" + sc;
    if (!this.p.layers[key]) key = s + "|static";
    if (!this.p.layers[key]) return null;
    if (!this.cache[key]) this.cache[key] = decodeLayer(this.p.layers[key]);
    return this.cache[key];
  };
  Engine.prototype.setLayer = function (f, sc, arr) { const key = f + "|" + sc; this.p.layers[key] = arr instanceof Float32Array ? arr : Float32Array.from(arr); delete this.cache[key]; };
  Engine.prototype.removeLayer = function (key) { delete this.p.layers[key]; delete this.cache[key]; };
  Engine.prototype.spec = function (f, obj) { const m = (this.lib.factors[f] && this.lib.factors[f].membership) || {}; return m[obj] || m["default"]; };
  Engine.prototype.objective = function (o) { return this.lib.objectives[o]; };
  Engine.prototype.factors = function (o, exclude) { return Object.keys(this.objective(o).factors).filter((f) => !(exclude || []).includes(f)); };
  /* validation: which factors are usable for this objective and scenario */
  Engine.prototype.check = function (o, sc, exclude) {
    const all = this.factors(o, exclude), used = [], missing = [], nospec = [], staticInFuture = [];
    all.forEach((f) => { if (!this.lib.factors[f]) { missing.push(f); return; }
      if (!this.hasLayer(f, sc)) missing.push(f); else if (!this.spec(f, o)) nospec.push(f); else { used.push(f); if (sc !== "baseline" && !this.isDynamic(f)) staticInFuture.push(f); } });
    return { used, missing, nospec, staticInFuture, hasLanduse: this.hasLayer("lulc", sc) };
  };
  /* cfg: {objective, scenario, weights:{f:w}, exclude:[], domain, lambda, feasibility:"hard"|"none"} */
  Engine.prototype.score = function (cfg) {
    const o = this.objective(cfg.objective), n = this.n, chk = this.check(cfg.objective, cfg.scenario, cfg.exclude);
    const facs = chk.used, s = new Float64Array(n);
    if (!facs.length) return s.fill(NaN);
    let wsum = 0; const w = {};
    facs.forEach((f) => { const d = (o.factors[f] || {}).expert_weight; w[f] = cfg.weights && cfg.weights[f] != null ? +cfg.weights[f] : d != null ? +d : 1; wsum += w[f]; });
    if (wsum <= 0) return s.fill(NaN);
    facs.forEach((f) => { const a = this.raw(f, cfg.scenario), sp = this.spec(f, cfg.objective), wf = w[f] / wsum; for (let i = 0; i < n; i++) s[i] += wf * member(a[i], sp); });
    if (cfg.lambda > 0 && cfg.scenario !== "baseline" && o.climate_relevance) {
      const cr = new Float64Array(n), cnt = new Float64Array(n);
      o.climate_relevance.forEach((v) => { const sp = (this.lib.crm || {})[v], fu = this.raw(v, cfg.scenario), ba = this.raw(v, "baseline");
        if (!sp || !fu || !ba || fu === ba) return;
        for (let i = 0; i < n; i++) { let d = fu[i] - ba[i]; if (sp.variable === "neg_delta") d = -d; const m = member(d, sp); if (m === m) { cr[i] += m; cnt[i]++; } } });
      for (let i = 0; i < n; i++) if (cnt[i]) s[i] = (1 - cfg.lambda) * s[i] + cfg.lambda * (cr[i] / cnt[i]);
    }
    const fe = (o.feasibility || []).filter((f) => this.hasLayer(f, cfg.scenario) && this.spec(f, "default"));
    if (cfg.feasibility !== "none" && fe.length) { const fl = fe.map((f) => [this.raw(f, cfg.scenario), this.spec(f, "default")]);
      for (let i = 0; i < n; i++) { let t = 0; fl.forEach(([a, sp]) => (t += member(a[i], sp))); t /= fl.length; s[i] = t > 0.25 ? s[i] : (t === t ? 0 : NaN); } }
    if (chk.hasLanduse && this.lib.factors.lulc && this.lib.factors.lulc.domains) {
      const dom = this.lib.factors.lulc.domains[cfg.domain || o.domain_default || "agricultural"] || [], lu = this.raw("lulc", cfg.scenario);
      if (dom.length) for (let i = 0; i < n; i++) if (!dom.includes(lu[i])) s[i] = NaN;
    }
    for (let i = 0; i < n; i++) if (!(s[i] === s[i])) s[i] = NaN;
    return s;
  };
  Engine.prototype.rowArea = function () {        // km² per row (exact on the sphere for geographic grids)
    const g = this.g, out = new Float64Array(g.nrows);
    if (g.epsg >= 4000 && g.epsg < 5000) { const R = 6371.0088, r = (d) => (d * Math.PI) / 180;
      for (let i = 0; i < g.nrows; i++) out[i] = R * R * r(g.res) * Math.abs(Math.sin(r(g.y0 - i * g.res)) - Math.sin(r(g.y0 - (i + 1) * g.res))); }
    else out.fill((g.res / 1000) ** 2);
    return out;
  };
  function quantile(arr, q) { const v = []; for (const x of arr) if (x === x) v.push(x); v.sort((a, b) => a - b); if (!v.length) return NaN; const p = (v.length - 1) * q, lo = Math.floor(p); return v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (p - lo); }
  function classify(s, method) {
    const br = method === "quantile" ? [0.2, 0.4, 0.6, 0.8].map((q) => quantile(s, q)) : BREAKS, c = new Float64Array(s.length);
    for (let i = 0; i < s.length; i++) { if (!(s[i] === s[i])) { c[i] = NaN; continue; } let k = 0; while (k < 4 && s[i] >= br[k]) k++; c[i] = k; }
    return c;
  }
  Engine.prototype.areas = function (c) {
    const ra = this.rowArea(), nc = this.g.ncols, a = [0, 0, 0, 0, 0]; let t = 0;
    for (let i = 0; i < c.length; i++) { const v = c[i]; if (v === v) { const w = ra[(i / nc) | 0]; a[v] += w; t += w; } }
    return a.map((k, i) => ({ cls: CLASSES[i], km2: k, pct: t ? (100 * k) / t : 0 }));
  };
  function topMask(s, q) { const th = quantile(s, q), m = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) m[i] = s[i] === s[i] && s[i] >= th ? 1 : 0; return m; }
  Engine.prototype.hotspots = function (s, q, minCells) {
    const nr = this.g.nrows, nc = this.g.ncols, ra = this.rowArea(), m = topMask(s, q), lab = new Int32Array(s.length), regs = []; let id = 0;
    for (let i = 0; i < s.length; i++) {
      if (!m[i] || lab[i]) continue; id++; const st = [i]; lab[i] = id; let k = 0, area = 0, sum = 0, rs = 0, cs = 0;
      while (st.length) { const j = st.pop(), r = (j / nc) | 0, c = j % nc; k++; area += ra[r]; sum += s[j]; rs += r; cs += c;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const rr = r + dr, cc = c + dc; if (rr < 0 || cc < 0 || rr >= nr || cc >= nc) continue; const jj = rr * nc + cc; if (m[jj] && !lab[jj]) { lab[jj] = id; st.push(jj); } } }
      if (k >= (minCells || 2)) regs.push({ id, cells: k, area, mean: sum / k, r: rs / k, c: cs / k });
    }
    regs.sort((a, b) => b.area * b.mean - a.area * a.mean); regs.forEach((r, i) => (r.rank = i + 1));
    return { mask: m, regions: regs };
  };
  Engine.prototype.xy = function (r, c) { return [this.g.x0 + (c + 0.5) * this.g.res, this.g.y0 - (r + 0.5) * this.g.res]; };
  function dynamics(scores, q, ref) {
    ref = ref || "baseline";
    const b = topMask(scores[ref], q), fut = Object.keys(scores).filter((k) => k !== ref).map((k) => topMask(scores[k], q)), n = b.length, out = new Float64Array(n);
    for (let i = 0; i < n; i++) { const ok = Object.values(scores).every((s) => s[i] === s[i]); if (!ok) { out[i] = NaN; continue; }
      const any = fut.some((f) => f[i]), all = fut.length && fut.every((f) => f[i]); out[i] = b[i] && all ? 3 : b[i] && !any ? 1 : !b[i] && any ? 2 : 0; }
    return out;
  }
  function transitions(c0, c1) { let st = 0, up = 0, dn = 0, t = 0; for (let i = 0; i < c0.length; i++) { if (!(c0[i] === c0[i] && c1[i] === c1[i])) continue; t++; if (c1[i] > c0[i]) up++; else if (c1[i] < c0[i]) dn++; else st++; } return t ? { stable: (100 * st) / t, up: (100 * up) / t, down: (100 * dn) / t } : { stable: NaN, up: NaN, down: NaN }; }
  function rng(seed) { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  function gamma(r, a) { if (a < 1) return gamma(r, a + 1) * Math.pow(r(), 1 / a); const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) { let x, v; do { const u1 = r() || 1e-12, u2 = r(); x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0); v = v * v * v; const u = r() || 1e-12; if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; } }
  function dirichlet(r, alpha) { const g = alpha.map((a) => gamma(r, Math.max(a, 1e-3))), s = g.reduce((a, b) => a + b, 0); return g.map((x) => x / s); }
  /* weight Monte Carlo: frequency of top-quantile membership across draws (and scenarios) */
  Engine.prototype.weightMC = function (cfg, scenarios, draws, q, seed) {
    const r = rng(seed || 42), facs = this.check(cfg.objective, scenarios[0], cfg.exclude).used, base = this.score(cfg), tb = topMask(base, q);
    const w0 = facs.map((f) => (cfg.weights && cfg.weights[f] != null ? +cfg.weights[f] : 1)), ws = w0.reduce((a, b) => a + b, 0) || 1;
    const freq = new Float64Array(base.length); let runs = 0, jac = 0;
    scenarios.forEach((sc) => { for (let k = 0; k < draws; k++) {
      const d = dirichlet(r, w0.map((v) => (20 * Math.max(v, 1e-3)) / ws)), w = {}; facs.forEach((f, i) => (w[f] = d[i]));
      const s = this.score({ ...cfg, scenario: sc, weights: w }), t = topMask(s, q); let i1 = 0, u = 0;
      for (let i = 0; i < t.length; i++) { freq[i] += t[i]; i1 += t[i] & tb[i]; u += t[i] | tb[i]; }
      jac += u ? i1 / u : 1; runs++; } });
    for (let i = 0; i < freq.length; i++) freq[i] = base[i] === base[i] ? freq[i] / runs : NaN;
    return { freq, runs, meanJaccard: jac / runs };
  };
  Engine.prototype.dual = function (a, b, q) {
    const ta = topMask(a, q), tb = topMask(b, q), out = new Float64Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = a[i] === a[i] && b[i] === b[i] ? ta[i] + 2 * tb[i] : NaN;
    return out;
  };
  /* stats for a new factor's default membership */
  function stats(arr) { const v = []; for (const x of arr) if (x === x) v.push(x); v.sort((a, b) => a - b); const p = (q) => v[Math.min(v.length - 1, Math.floor(q * (v.length - 1)))];
    const u = new Set(), step = Math.max(1, Math.floor(v.length / 20000)); for (let i = 0; i < v.length && u.size <= 256; i += step) u.add(v[i]);
    return v.length ? { n: v.length, min: v[0], max: v[v.length - 1], p05: p(0.05), p50: p(0.5), p95: p(0.95), unique: u.size } : { n: 0 }; }

  const api = { Engine, member, classify, quantile, topMask, dynamics, transitions, rng, dirichlet, stats, decodeLayer, encodeLayer, CLASSES, BREAKS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.GeoAI = api;
})(typeof window !== "undefined" ? window : globalThis);
