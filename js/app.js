/* GeoAI-LTE Explorer v2 – user interface. Data never leaves the browser. */
{
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const G = window.GeoAI, A = window.GeoAIAgent, T = window.GeoTIFFLite;
const PROD = ["#e8e4d8", "#c7dcb0", "#86bf75", "#3d9a50", "#00593a"], DEG = ["#efe6d6", "#f3c98b", "#e48d4a", "#b84c26", "#6e1f12"];
const DYN = ["#e3e3e3", "#4f7fbf", "#e07b39", "#7a1f5c"], DUAL = ["#e3e3e3", "#3d9a50", "#c98a3a", "#5a2d82"];
const RAMP = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];
const MEMB = ["linear_increasing", "linear_decreasing", "trapezoidal", "sigmoid_increasing", "sigmoid_decreasing", "gaussian", "categorical", "identity"];
const CFG_KEY = "geoai-lte-config-v2";
const clone = (o) => JSON.parse(JSON.stringify(o));
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const st = { objective: null, scenario: "baseline", domain: "", cls: "fixed", lambda: 0, weights: {}, lte: true, view: "classes", overlay: null, last: null, pending: [] };
let P = null, E = null, conv = null;

/* ---------------------------------------------------------------- persistence */
function idb() { return new Promise((res, rej) => { try { const r = indexedDB.open("geoai-lte", 1); r.onupgradeneeded = () => r.result.createObjectStore("layers"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } }); }
async function idbPut(map) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction("layers", "readwrite"), s = tx.objectStore("layers"); s.clear(); Object.entries(map).forEach(([k, v]) => s.put(v, k)); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function idbAll() { const db = await idb(); return new Promise((res, rej) => { const out = {}, tx = db.transaction("layers"), c = tx.objectStore("layers").openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } else res(out); }; c.onerror = () => rej(c.error); }); }
function configOf(p) { const c = clone({ ...p, layers: undefined }); delete c.layers; return c; }
async function saveProject() {
  try { localStorage.setItem(CFG_KEY, JSON.stringify({ ...configOf(P), saved: new Date().toISOString(), custom_layers: !P._demoLayers })); } catch (e) { $("saveMsg").textContent = "This browser does not allow saving here."; return; }
  if (!P._demoLayers) { try { const m = {}; Object.keys(P.layers).forEach((k) => (m[k] = E.raw(k.split("|")[0], k.split("|")[1]).slice().buffer)); await idbPut(m); } catch (e) { $("saveMsg").textContent = "Settings saved; layers could not be stored in this browser (export the full project instead)."; return; } }
  $("saveMsg").textContent = "Saved in this browser.";
}
async function loadSaved(base) {
  let c = null; try { c = JSON.parse(localStorage.getItem(CFG_KEY) || "null"); } catch (e) { c = null; }
  if (!c) return base;
  const p = { ...base, ...c, layers: base.layers };
  if (c.custom_layers) { try { const m = await idbAll(); if (Object.keys(m).length) { p.layers = {}; Object.entries(m).forEach(([k, v]) => (p.layers[k] = new Float32Array(v))); p._demoLayers = false; } } catch (e) { /* keep demo layers */ } }
  return p;
}
async function loadRepoConfig(p) {     // site/project.config.json in a GitHub copy (only when served over http)
  if (!/^https?:/.test(location.protocol)) return p;
  try {
    const r = await fetch("project.config.json", { cache: "no-store" }); if (!r.ok) return p;
    const c = await r.json(); const out = applyConfig(p, c);
    if (Array.isArray(c.layer_files) && c.layer_files.length) {
      out.layers = {}; out._demoLayers = false; out.lte = c.lte || [];
      for (const lf of c.layer_files) { const b = await (await fetch(lf.path)).arrayBuffer(); const t = await T.read(b);
        if (!out.grid || c.grid_from_first !== false && Object.keys(out.layers).length === 0 && !c.grid) out.grid = T.gridFrom(t, c.max_cells || 600000);
        out.layers[lf.factor + "|" + (lf.scenario || "static")] = T.toGrid(t, out.grid, !!lf.categorical); }
    }
    return out;
  } catch (e) { console.warn("project.config.json not applied:", e); return p; }
}
function applyConfig(p, c) {
  const out = { ...p };
  ["title", "subtitle", "notice", "synthetic", "scenarios", "grid"].forEach((k) => { if (c[k] !== undefined) out[k] = clone(c[k]); });
  if (c.library) { out.library = clone(p.library);     // merge per objective / factor, so a partial override keeps the rest
    ["objectives", "factors", "crm"].forEach((k) => { Object.entries(c.library[k] || {}).forEach(([id, v]) => { out.library[k][id] = { ...(out.library[k][id] || {}), ...clone(v) }; }); }); }
  return out;
}

/* ---------------------------------------------------------------- drawing */
function geom(canvas) { const box = canvas.parentElement, W = box.clientWidth, H = box.clientHeight, dpr = window.devicePixelRatio || 1; canvas.width = W * dpr; canvas.height = H * dpr;
  const s = Math.min(W / P.grid.ncols, H / P.grid.nrows); return { W, H, dpr, s, ox: (W - P.grid.ncols * s) / 2, oy: (H - P.grid.nrows * s) / 2 }; }
function paint(canvas, values, colour, pts) {
  const g = geom(canvas), NC = P.grid.ncols, NR = P.grid.nrows, off = document.createElement("canvas"); off.width = NC; off.height = NR;
  if (!values || values.length !== NC * NR) return;
  const oc = off.getContext("2d"), img = oc.createImageData(NC, NR);
  for (let i = 0; i < values.length; i++) { const v = values[i]; if (v === v) { const c = colour(v); if (c) img.data.set([c[0], c[1], c[2], 255], i * 4); } }
  oc.putImageData(img, 0, 0);
  const ctx = canvas.getContext("2d"); ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0); ctx.imageSmoothingEnabled = false; ctx.clearRect(0, 0, g.W, g.H);
  ctx.drawImage(off, g.ox, g.oy, NC * g.s, NR * g.s);
  if (pts && P.lte && P.lte.length) { ctx.fillStyle = "#d62728"; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1;
    P.lte.forEach(([r, c]) => { ctx.beginPath(); ctx.arc(g.ox + (c + 0.5) * g.s, g.oy + (r + 0.5) * g.s, Math.max(2.2, Math.min(5, g.s * 0.55)), 0, 7); ctx.fill(); ctx.stroke(); }); }
}
const catColour = (pal) => { const C = pal.map(hex); return (v) => C[v]; };
function rampColour(lo, hi) { return (v) => { const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1))) * 4, i = Math.min(3, Math.floor(t)), f = t - i; return RAMP[i].map((a, k) => Math.round(a + (RAMP[i + 1][k] - a) * f)); }; }
const pal = () => (/degrad|erosion|vulnerab/.test(st.objective || "") ? DEG : PROD);
function legendHTML(items) { return items.map(([c, l]) => `<span><i style="background:${c}"></i>${esc(l)}</span>`).join("") + (st.lte && P.lte && P.lte.length ? `<span><i style="background:#d62728;border-radius:50%"></i>Existing LTE (context only)</span>` : ""); }
function rampLegend(lo, hi, label) { return `<span>${esc(label)}: ${fmt(lo)}</span><span style="display:inline-block;width:120px;height:12px;background:linear-gradient(90deg,${RAMP.map((c) => `rgb(${c})`).join(",")});border-radius:2px"></span><span>${fmt(hi)}</span>`; }
const fmt = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en") : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3));

/* ---------------------------------------------------------------- core update */
function cfg(sc) { const w = {}; const ws = st.weights[st.objective] || {}; Object.keys(ws).forEach((k) => (w[k] = ws[k])); return { objective: st.objective, scenario: sc || st.scenario, weights: w, domain: st.domain || null, lambda: st.lambda, exclude: Object.keys(w).filter((k) => w[k] === 0) }; }
function update() {
  const s = E.score(cfg()), c = G.classify(s, st.cls); const h = E.hotspots(s, 0.9, 2);
  st.last = { s, c, regions: h.regions.slice(0, 10), mask: h.mask };
  drawMain();
  renderTOC();
  const a = E.areas(c), tot = a.reduce((x, r) => x + r.km2, 0);
  $("areaTitle").textContent = `Priority classes, ${E.label(st.scenario)}`;
  $("bars").innerHTML = a.map((r, i) => `<div class="bar"><span>${r.cls}</span><span><b style="width:${r.pct.toFixed(1)}%;background:${pal()[i]}"></b></span><span>${r.pct.toFixed(1)} %</span></div>`).join("");
  $("areaNote").textContent = tot ? `${Math.round(tot).toLocaleString("en")} km² classified (${st.cls === "fixed" ? "expert class breaks 1–3–5–7 on the 0–9 scale" : "quintiles of the score"}).` : "Nothing classified: no usable layers for this objective and scenario (see Data).";
  $("hot").innerHTML = st.last.regions.map((r) => { const [x, y] = E.xy(r.r, r.c); return `<tr><td>${r.rank}</td><td class="n">${Math.round(r.area).toLocaleString("en")}</td><td class="n">${r.mean.toFixed(3)}</td><td class="n">${fmt(x)}</td><td class="n">${fmt(y)}</td></tr>`; }).join("") || `<tr><td colspan="5" class="small">No hotspot regions.</td></tr>`;
  const chk = E.check(st.objective, st.scenario, cfg().exclude);
  $("checkmsg").innerHTML = chk.used.length ? `${chk.used.length} factors used${chk.missing.length ? `; <span class="bad">no data for ${esc(chk.missing.map(fname).join(", "))}</span>` : ""}${chk.staticInFuture.length && st.scenario !== "baseline" ? `; ${chk.staticInFuture.length} static layers held constant` : ""}.` : `<span class="bad">No data for this objective. Upload layers in the Data tab.</span>`;
  drawMinis();
}
function drawMain() {
  const v = st.view, L = $("legend");
  if (v === "classes") { paint($("map"), st.last.c, catColour(pal()), st.lte); L.innerHTML = legendHTML(G.CLASSES.map((c, i) => [pal()[i], c])); }
  else if (v === "score") { paint($("map"), st.last.s, rampColour(0, 1), st.lte); L.innerHTML = rampLegend(0, 1, "Priority score") + legendHTML([]); }
  else if (v === "hotspots") { const m = new Float64Array(st.last.s.length); for (let i = 0; i < m.length; i++) m[i] = st.last.s[i] === st.last.s[i] ? st.last.mask[i] : NaN; paint($("map"), m, catColour(["#e3e3e3", "#5a2d82"]), st.lte); L.innerHTML = legendHTML([["#e3e3e3", "Not a hotspot"], ["#5a2d82", "Top 10 % hotspot"]]); }
  else if (v === "agent" && st.overlay) { const o = st.overlay; paint($("map"), o.values, o.ramp ? rampColour(0, 1) : catColour(o.palette), st.lte); L.innerHTML = o.ramp ? rampLegend(0, 1, o.label) + legendHTML([]) : legendHTML(o.palette.map((c, i) => [c, o.labels[i]])); }
  else if (v.startsWith("layer:")) { const [f, sc] = v.slice(6).split("|"); const a = E.raw(f, sc); const s = G.stats(a); paint($("map"), a, rampColour(s.p05, s.p95), false); L.innerHTML = rampLegend(s.p05, s.p95, `${fname(f)} (${sc === "static" ? "static" : E.label(sc)}), 5–95 %`); }
}
function drawMinis() {
  const ids = E.scenarioIds(), scores = {};
  $("minis").innerHTML = ids.map((id, i) => `<figure><div class="fig" style="aspect-ratio:${P.grid.ncols}/${P.grid.nrows}"><canvas id="mini${i}"></canvas></div><figcaption>${esc(E.label(id))}${P.scenarios[i].period ? " · " + esc(P.scenarios[i].period) : ""}</figcaption></figure>`).join("")
    + (ids.length > 1 && ids.includes("baseline") ? `<figure><div class="fig" style="aspect-ratio:${P.grid.ncols}/${P.grid.nrows}"><canvas id="miniDyn"></canvas></div><figcaption>Top-decile dynamics: <span style="color:#4f7fbf">declining</span>, <span style="color:#e07b39">emerging</span>, <span style="color:#7a1f5c">persistent</span></figcaption></figure>` : "");
  ids.forEach((id, i) => { scores[id] = E.score(cfg(id)); paint($("mini" + i), G.classify(scores[id], st.cls), catColour(pal()), false); });
  if ($("miniDyn")) paint($("miniDyn"), G.dynamics(scores, 0.9), catColour(DYN), false);
  if (ids.includes("baseline")) { const c0 = G.classify(scores.baseline, st.cls);
    $("trans").textContent = ids.filter((i) => i !== "baseline").map((id) => { const t = G.transitions(c0, G.classify(scores[id], st.cls)); return `Baseline → ${E.label(id)}: ${t.stable.toFixed(1)} % keeps its class, ${t.up.toFixed(1)} % rises, ${t.down.toFixed(1)} % falls.`; }).join(" ") + (ids.length > 1 ? " Layers without scenario versions are held constant." : ""); }
  else $("trans").textContent = "";
}
const fname = (f) => (P.library.factors[f] && P.library.factors[f].name) || f;

/* ---------------------------------------------------------------- explore controls */
function buildExplore() {
  if (!P.library.objectives[st.objective]) st.objective = Object.keys(P.library.objectives)[0];
  if (!E.scenarioIds().includes(st.scenario)) st.scenario = E.scenarioIds()[0];
  $("obj").innerHTML = Object.entries(P.library.objectives).map(([k, o]) => `<option value="${esc(k)}">${esc(o.title)}</option>`).join(""); $("obj").value = st.objective;
  $("scn").innerHTML = P.scenarios.map((s) => `<button data-s="${esc(s.id)}" class="${s.id === st.scenario ? "on" : ""}">${esc(s.label || s.id)}</button>`).join("");
  $("scn").querySelectorAll("button").forEach((b) => (b.onclick = () => { st.scenario = b.dataset.s; buildExplore(); update(); }));
  const o = P.library.objectives[st.objective], ws = (st.weights[st.objective] = st.weights[st.objective] || {});
  Object.keys(o.factors).forEach((f) => { if (ws[f] == null) ws[f] = o.factors[f].expert_weight != null ? +o.factors[f].expert_weight : 1; });
  $("wsrc").textContent = Object.values(o.factors).every((v) => v.expert_weight != null) ? "(expert weights)" : "(equal until expert weights are set in Settings)";
  $("weights").innerHTML = Object.keys(o.factors).map((f) => `<div class="w"><span>${esc(fname(f))}${E.hasLayer(f, st.scenario) ? "" : ' <span class="bad">· no data</span>'}</span><input type="range" min="0" max="5" step="0.1" value="${ws[f]}" data-f="${esc(f)}" aria-label="${esc(fname(f))} weight"><span>${(+ws[f]).toFixed(1)}</span></div>`).join("");
  $("weights").querySelectorAll("input").forEach((i) => (i.oninput = () => { ws[i.dataset.f] = +i.value; i.nextElementSibling.textContent = (+i.value).toFixed(1); update(); }));
  $("lamv").textContent = st.lambda.toFixed(2); $("lam").value = st.lambda; $("dom").value = st.domain; $("cls").value = st.cls;
  buildView();
}
function renderTOC() {
  if (!$("tocRows")) return;
  const rows = [];
  rows.push(`<tr><td><input type="checkbox" checked disabled></td><td><strong>Priority outputs</strong></td></tr>`);
  rows.push(`<tr><td>${st.view==="classes"?"●":"○"}</td><td>Priority classes</td></tr>`);
  rows.push(`<tr><td>${st.view==="score"?"●":"○"}</td><td>Priority score</td></tr>`);
  rows.push(`<tr><td>${st.view==="hotspots"?"●":"○"}</td><td>Top 10% hotspots</td></tr>`);
  if (st.overlay) rows.push(`<tr><td>${st.view==="agent"?"●":"○"}</td><td>Agent result: ${esc(st.overlay.title)}</td></tr>`);
  rows.push(`<tr><td></td><td class="small">Input layers</td></tr>`);
  Object.keys(P.layers).sort().slice(0,18).forEach((k)=>{ const [f,sc]=k.split("|"); const on = st.view===("layer:"+k); rows.push(`<tr><td>${on?"●":"○"}</td><td>${esc(fname(f))} <span class="small">(${esc(sc === "static" ? "static" : E.label(sc))})</span></td></tr>`); });
  $("tocRows").innerHTML = rows.join("");
}
function buildView() {
  const opts = [["classes", "Priority classes"], ["score", "Priority score"], ["hotspots", "Top-10 % hotspots"]];
  if (st.overlay) opts.push(["agent", "Agent result: " + st.overlay.title]);
  Object.keys(P.layers).sort().forEach((k) => { const [f, sc] = k.split("|"); opts.push(["layer:" + k, `Input: ${fname(f)} (${sc === "static" ? "static" : E.label(sc)})`]); });
  if (!opts.some(([v]) => v === st.view)) st.view = "classes";
  $("view").innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(""); $("view").value = st.view;
  if ($("viewClone")) { $("viewClone").innerHTML = $("view").innerHTML; $("viewClone").value = st.view; }
  renderTOC();
}
function syncView(v){ st.view=v; if($("view")) $("view").value=v; if($("viewClone")) $("viewClone").value=v; drawMain(); renderTOC(); }
$("view").onchange = () => syncView($("view").value);
if ($("viewClone")) $("viewClone").onchange = () => syncView($("viewClone").value);
$("obj").onchange = () => { st.objective = $("obj").value; st.overlay = null; buildExplore(); update(); };
$("dom").onchange = () => { st.domain = $("dom").value; update(); };
$("cls").onchange = () => { st.cls = $("cls").value; update(); };
$("lam").oninput = () => { st.lambda = +$("lam").value; $("lamv").textContent = st.lambda.toFixed(2); update(); };
$("reset").onclick = () => { st.weights[st.objective] = {}; buildExplore(); update(); };
$("lteBtn").onclick = () => { st.lte = !st.lte; $("lteBtn").classList.toggle("on", st.lte); $("lteBtn").textContent = st.lte ? "LTE context on" : "LTE context off"; drawMain(); };
const agentPane=$("pane-agent"), planBox=$("planbox"), originalParent=agentPane.parentNode;
function dockAgent(on){document.body.classList.toggle("agent-layout",on);$("agentDock").hidden=true;if(planBox.parentNode!==agentPane)agentPane.appendChild(planBox);if(agentPane.parentNode!==originalParent)originalParent.appendChild(agentPane);}

document.querySelectorAll(".tabs button[data-tab]").forEach((b) => (b.onclick = () => { const agent=b.dataset.tab==="agent";dockAgent(agent);document.querySelectorAll(".tabs button[data-tab]").forEach((x) => x.classList.toggle("on", x === b)); document.querySelectorAll(".pane[id^=pane-]").forEach((p) => p.classList.toggle("on", p.id === "pane-" + b.dataset.tab)); if (agent) $("msg").focus({preventScroll:true}); }));

/* ---------------------------------------------------------------- downloads */
let DL = null; if (window.claude && window.claude.use) window.claude.use("downloads").then((d) => (DL = d)).catch(() => {});
async function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: type || "application/octet-stream" });
  try { if (DL) { await DL.save({ filename: name, data: blob }); $("dlMsg").textContent = `${name} saved.`; return; }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); $("dlMsg").textContent = `${name} prepared.`;
  } catch (e) { $("dlMsg").textContent = "The download was declined or blocked here."; }
}
const csv = () => "rank,area_km2,mean_score,x,y,crs\n" + st.last.regions.map((r) => { const [x, y] = E.xy(r.r, r.c); return [r.rank, Math.round(r.area), r.mean.toFixed(4), x, y, "EPSG:" + P.grid.epsg].join(","); }).join("\n");
const tag = () => `${st.objective}_${st.scenario}`;
$("dlTif").onclick = () => download(tag() + "_score.tif", T.write(st.last.s, P.grid), "image/tiff");
$("dlCls").onclick = () => download(tag() + "_classes.tif", T.write(st.last.c, P.grid), "image/tiff");
$("dlCsv").onclick = () => download(tag() + "_hotspots.csv", csv(), "text/csv");
$("cpCsv").onclick = () => navigator.clipboard.writeText(csv()).then(() => ($("dlMsg").textContent = "Hotspot CSV copied."), () => ($("dlMsg").textContent = "Copy was refused by the browser."));

/* ---------------------------------------------------------------- agent */
const EX = ["Identify priority agricultural landscapes for LTEs investigating erosion mitigation under SSP5-8.5.", "Identify research hotspots for cover-crop experiments under changing drought conditions.", "Compare suitable regions for grassland experiments under baseline and future climate scenarios.", "Identify robust research hotspots for degradation across all climate scenarios.", "Assess how changing expert weights influences soil carbon priorities.", "help"];
function addMsg(who, text) { const d = document.createElement("div"); d.className = "msg " + who; d.textContent = text; $("chat").appendChild(d); $("chat").scrollTop = $("chat").scrollHeight; }
function showReply(r) {
  addMsg("agent", r.reply);
  $("options").innerHTML = (r.options || []).map((o, i) => `<button data-i="${i}">${esc(o.label)}</button>`).join("");
  $("options").querySelectorAll("button").forEach((b) => (b.onclick = () => { const o = r.options[+b.dataset.i]; addMsg("user", o.label); showReply(conv.choose(o.id)); }));
  syncPlanBox();
  refreshAgent();
}
function syncPlanBox() {
  planDirty=false;
  const q = conv.q; $("pRun").disabled = !(conv.plan && !conv.plan.blocking.length && !conv.pending);
  $("pObj").innerHTML = Object.entries(P.library.objectives).map(([k, o]) => `<option value="${esc(k)}">${esc(o.title)}</option>`).join("");
  $("pIntent").innerHTML = A.INTENTS.map((i) => `<option value="${i}">${i.replace(/_/g, " ")}</option>`).join("");
  $("pScn").innerHTML = P.scenarios.map((s) => `<label style="font-weight:500;display:inline-flex;gap:6px;align-items:center;margin-right:10px"><input type="checkbox" value="${esc(s.id)}" ${(q ? q.scenarios.includes(s.id) : s.id===st.scenario) ? "checked" : ""}>${esc(s.label || s.id)}</label>`).join("");
  if(!q){$("pObj").value=st.objective;$("pDom").value=st.domain;}
  if (q) { $("pObj").value = q.objective; $("pIntent").value = q.intent; $("pDom").value = q.domain || ""; $("pQ").value = Math.round(100 * (1 - q.hotspot_quantile)); }
  renderPlanFactors(q ? q.objective : st.objective);
  refreshAgent();
  $("pStatus").textContent=q?"Edit criteria and weights, then apply. Run only after reviewing the updated plan.":"Ask a question or create a plan from the current map.";

}
function renderPlanFactors(obj){const o=P.library.objectives[obj];if(!o)return;const q=conv.q, same=q&&q.objective===obj, w=same&&conv.plan?conv.plan.weights:st.weights[obj]||{};$("pFactors").innerHTML='<h3>Criteria and weights</h3><table><thead><tr><th>Use</th><th>Criterion</th><th>Weight</th></tr></thead><tbody>'+Object.entries(o.factors).map(([f,v])=>`<tr><td><input type="checkbox" data-use="${esc(f)}" ${same&&q.factors_exclude.includes(f)?'':'checked'}></td><td>${esc(fname(f))}</td><td><input type="number" min="0" max="100" step="0.1" data-weight="${esc(f)}" value="${w[f]??v.expert_weight??1}"></td></tr>`).join('')+'</tbody></table>';}
$("pObj").onchange=()=>renderPlanFactors($("pObj").value);
$("planbox").addEventListener("input",()=>{planDirty=true;$("pRun").disabled=true;$("pStatus").textContent="Unapplied edits — apply changes before approval.";});
let agentBusy = false;
let planDirty=false;
function refreshAgent(){if(!conv)return;const ready=!!conv.plan&&!conv.pending&&!conv.plan.blocking.length;const done=!!conv.lastResult;const stage=done?2:ready?1:0;$("agentStage").querySelectorAll("span").forEach((el,i)=>el.classList.toggle("current",i===stage));$("agentRefine").hidden=!ready;$("agentHint").textContent=ready?(done?"Review or refine and run again.":"Review the plan above before running."):"Ask a question or choose an analysis.";const f=$("agentFactor"),prev=f.value;f.innerHTML=(conv.plan?.factors||[]).map(r=>`<option value="${esc(r.name)}">${esc(r.name)}</option>`).join("");if([...f.options].some(o=>o.value===prev))f.value=prev;}
$("agentStart").onclick=async()=>{const q={erosion:"Where are erosion hotspots under SSP5-8.5?",drought:"Identify drought adaptation priorities under SSP5-8.5",compare:"Compare erosion priorities between baseline and SSP5-8.5",sensitivity:"Assess how changing expert weights influences soil carbon priorities."}[$("agentTask").value];if(!q||agentBusy)return;await sendMsg("reset");await sendMsg(q);};
for(const [id,prefix] of [["agentMore","increase the weight of "],["agentLess","decrease the weight of "],["agentExclude","exclude "]])$(id).onclick=()=>{const f=$("agentFactor").value;if(f)sendMsg(prefix+f);};
async function sendMsg(text) {
  if (!text.trim() || agentBusy) return; if(planDirty && /^(run|approve|execute|yes|ok|okay|go ahead|do it|start)\b/i.test(text.trim())){addMsg("agent","Apply the edited plan before running it.");return;} agentBusy = true; addMsg("user", text); $("msg").value = "";
  conv.engine = E; conv.lib = P.library; conv.scenarios = P.scenarios; conv.llm = llmFn();
  try { $("send").disabled=true; showReply(await conv.send(text, runPlan)); } catch(e) { addMsg("agent", "Analysis could not finish: " + e.message); } finally { agentBusy = false; $("send").disabled=false; }
}
$("send").onclick = () => sendMsg($("msg").value);
document.querySelectorAll("[data-command]").forEach(b=>b.onclick=()=>sendMsg(b.dataset.command));
$("msg").addEventListener("keydown", (e) => { if (e.key === "Enter") sendMsg($("msg").value); });
$("examples").innerHTML = EX.map((t, i) => `<button data-i="${i}">${esc(t.length > 46 ? t.slice(0, 44) + "…" : t)}</button>`).join("");
$("examples").querySelectorAll("button").forEach((b) => (b.onclick = () => sendMsg(EX[+b.dataset.i])));
$("pApply").onclick = () => {if(agentBusy)return;const obj=$("pObj").value, sc=[...$("pScn").querySelectorAll("input:checked")].map(i=>i.value);if(!sc.length){$("pStatus").textContent="Choose at least one scenario.";return;}const abs={}, ex=[];for(const i of $("pFactors").querySelectorAll("[data-weight]")){const f=i.dataset.weight,v=Number(i.value),use=[...$("pFactors").querySelectorAll("[data-use]")].find(x=>x.dataset.use===f).checked;if(!i.value||!Number.isFinite(v)||v<0||v>100){$("pStatus").textContent="Enter valid weights (0–100).";return;}if(!use||v===0)ex.push(f);else abs[f]=v;}if(!Object.keys(abs).length){$("pStatus").textContent="Keep at least one positive criterion.";return;}const q=A.parse("",P.library,P.scenarios);Object.assign(q,{objective:obj,scenarios:sc,domain:$("pDom").value||null,intent:$("pIntent").value,hotspot_quantile:1-Math.max(1,Math.min(50,+$("pQ").value||10))/100,unresolved:[],factors_exclude:ex,absolute_weights:abs});if(q.intent==="multi_objective"){ $("pStatus").textContent="Use a conversation to select two objectives.";return;}conv.q=q;conv.pending=null;addMsg("user","Applied direct plan edits.");showReply(conv.replan());};
$("pRun").onclick = () => sendMsg("run");

async function runPlan(plan) {
  const q = plan.query, w = {}; Object.keys(P.library.objectives[q.objective].factors).forEach((f) => (w[f] = q.factors_exclude.includes(f) ? 0 : plan.weights[f] != null ? plan.weights[f] : 1));
  st.objective = q.objective; st.weights[q.objective] = w; st.domain = q.domain || ""; st.lambda = q.climate_lambda; st.scenario = q.scenarios[q.scenarios.length - 1]; st.overlay = null; st.view = "classes";
  buildExplore(); update();
  const qq = q.hotspot_quantile, areas = (c) => E.areas(c).map((r) => `${r.cls} ${r.pct.toFixed(1)} %`).join(", ");
  const lines = [`Executed: ${q.intent.replace(/_/g, " ")} for “${P.library.objectives[q.objective].title}”.`];
  if (P.synthetic) lines.push("(synthetic demonstration data)");
  if (q.intent === "describe_factors") return { text: "Factors: " + plan.factors.map((r) => `${r.name} [${r.membership}, w=${r.weight.toFixed(2)}]`).join("; ") };
  if (q.intent === "prioritise" || q.intent === "compare_mcda_ml") {
    q.scenarios.forEach((sc) => { const s = E.score(cfg(sc)), h = E.hotspots(s, qq, 2); lines.push(`${E.label(sc)}: ${areas(G.classify(s, st.cls))}. Largest top-${Math.round(100 * (1 - qq))} % region: ${h.regions[0] ? Math.round(h.regions[0].area).toLocaleString("en") + " km², mean score " + h.regions[0].mean.toFixed(2) : "none"}.`); });
    if (q.intent === "compare_mcda_ml") lines.push("The Random Forest comparison (spatial CV, area of applicability) runs in the Python CLI or the QGIS plugin: geoai ml --objective " + q.objective);
  }
  if (q.intent === "compare_scenarios") { const sc = {}; q.scenarios.forEach((s) => (sc[s] = E.score(cfg(s))));
    if (sc.baseline) { const c0 = G.classify(sc.baseline, st.cls); q.scenarios.filter((s) => s !== "baseline").forEach((s) => { const t = G.transitions(c0, G.classify(sc[s], st.cls)); lines.push(`Baseline → ${E.label(s)}: ${t.stable.toFixed(1)} % stable, ${t.up.toFixed(1)} % higher, ${t.down.toFixed(1)} % lower priority class.`); });
      const d = G.dynamics(sc, qq), ra = E.rowArea(), nc = P.grid.ncols, km = [0, 0, 0, 0]; for (let i = 0; i < d.length; i++) if (d[i] === d[i]) km[d[i]] += ra[(i / nc) | 0];
      lines.push(`Top-${Math.round(100 * (1 - qq))} % hotspots: persistent ${Math.round(km[3]).toLocaleString("en")} km², emerging ${Math.round(km[2]).toLocaleString("en")} km², declining ${Math.round(km[1]).toLocaleString("en")} km².`);
      st.overlay = { title: "hotspot dynamics", values: d, palette: DYN, labels: ["Not a hotspot", "Declining", "Emerging", "Persistent"] }; }
  }
  if (q.intent === "robust_hotspots" || q.intent === "weight_sensitivity") {
    const scs = q.intent === "robust_hotspots" ? q.scenarios : [q.scenarios[q.scenarios.length - 1]], mc = E.weightMC(cfg(scs[0]), scs, q.intent === "robust_hotspots" ? 10 : 20, qq, 42);
    let rob = 0; const ra = E.rowArea(), nc = P.grid.ncols; for (let i = 0; i < mc.freq.length; i++) if (mc.freq[i] >= 0.8) rob += ra[(i / nc) | 0];
    lines.push(q.intent === "robust_hotspots" ? `Robust hotspots: ${Math.round(rob).toLocaleString("en")} km² are in the top ${Math.round(100 * (1 - qq))} % in ≥ 80 % of ${mc.runs} scenario × weight runs.` : `Across ${mc.runs} weight draws, the top-${Math.round(100 * (1 - qq))} % map overlaps the reference by ${(100 * mc.meanJaccard).toFixed(0)} % on average (Jaccard).`);
    st.overlay = { title: "hotspot frequency", values: mc.freq, ramp: true, label: "Share of runs in the top quantile" };
  }
  if (q.intent === "multi_objective" && q.secondary_objective) { const sc = q.scenarios[q.scenarios.length - 1], a = E.score(cfg(sc)), b = E.score({ ...cfg(sc), objective: q.secondary_objective, weights: {}, exclude: [] }), d = E.dual(a, b, 0.8);
    const ra = E.rowArea(), nc = P.grid.ncols, km = [0, 0, 0, 0]; for (let i = 0; i < d.length; i++) if (d[i] === d[i]) km[d[i]] += ra[(i / nc) | 0];
    lines.push(`Top-quintile overlap under ${E.label(sc)}: both objectives ${Math.round(km[3]).toLocaleString("en")} km², ${q.objective} only ${Math.round(km[1]).toLocaleString("en")} km², ${q.secondary_objective} only ${Math.round(km[2]).toLocaleString("en")} km².`);
    st.overlay = { title: "dual priority", values: d, palette: DUAL, labels: ["Neither", q.objective + " only", q.secondary_objective + " only", "Both"] }; }
  plan.warnings.forEach((wn) => lines.push("Note: " + wn));
  if (st.overlay) { st.view = "agent"; buildView(); drawMain(); }
  return { text: lines.join("\n") };
}
function llmFn() { const p = $("lProv").value; if (!p) return null; return A.llmParser({ provider: p, url: $("lUrl").value, model: $("lModel").value, key: $("lKey").value }); }

/* ---------------------------------------------------------------- data upload */
const slug = (s) => s.toLowerCase().replace(/\.[^.]+$/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "layer";
function guess(name) {
  const n = name.toLowerCase(); let sc = "static", f = null;
  P.scenarios.forEach((s) => { if (s.id !== "baseline" && (n.includes(s.id.toLowerCase()) || n.includes(String(s.label || "").toLowerCase().replace(/[^a-z0-9]/g, "")))) sc = s.id; });
  if (sc === "static" && /baseline|hist|current|ref/.test(n)) sc = "baseline";
  const keys = Object.keys(P.library.factors).sort((a, b) => b.length - a.length); for (const k of keys) if (n.includes(k)) { f = k; break; }
  return { factor: f || "__new__", scenario: sc };
}
async function readFiles(files) {
  for (const file of files) { try { const t = await T.read(await file.arrayBuffer()); if (!t.square) throw new Error("non-square pixels are not supported");
      const g = guess(file.name), s = G.stats(t.data); st.pending.push({ name: file.name, t, ...g, newId: slug(file.name), categorical: s.unique <= 30 && Number.isInteger(s.min) && Number.isInteger(s.max), stats: s, addTo: st.objective }); }
    catch (e) { st.pending.push({ name: file.name, error: e.message }); } }
  renderPending();
}
function renderPending() {
  const facOpts = (sel) => `<option value="__new__">New factor…</option>` + Object.entries(P.library.factors).map(([k, v]) => `<option value="${esc(k)}" ${k === sel ? "selected" : ""}>${esc(v.name || k)}</option>`).join("");
  const scOpts = (sel) => `<option value="static">static (all scenarios)</option>` + P.scenarios.map((s) => `<option value="${esc(s.id)}" ${s.id === sel ? "selected" : ""}>${esc(s.label || s.id)}</option>`).join("");
  const objOpts = (sel) => `<option value="">no objective</option>` + Object.entries(P.library.objectives).map(([k, o]) => `<option value="${esc(k)}" ${k === sel ? "selected" : ""}>${esc(o.title)}</option>`).join("");
  $("pending").innerHTML = st.pending.map((p, i) => p.error ? `<p class="small bad">${esc(p.name)}: ${esc(p.error)}</p>` : `<details open><summary>${esc(p.name)} · ${p.t.width}×${p.t.height} · EPSG:${p.t.epsg || "?"} · ${fmt(p.t.resX)} ${p.t.epsg >= 4000 && p.t.epsg < 5000 ? "°" : "m"}</summary>
    <div style="display:grid;gap:8px;margin-top:8px"><div class="row2"><div><label>Factor</label><select data-k="factor" data-i="${i}">${facOpts(p.factor)}</select></div><div><label>Scenario</label><select data-k="scenario" data-i="${i}">${scOpts(p.scenario)}</select></div></div>
    <div class="row2" ${p.factor === "__new__" ? "" : 'style="display:none"'}><div><label>New factor id</label><input type="text" data-k="newId" data-i="${i}" value="${esc(p.newId)}"></div><div><label>Use in objective</label><select data-k="addTo" data-i="${i}">${objOpts(p.addTo)}</select></div></div>
    <label style="font-weight:500"><input type="checkbox" data-k="categorical" data-i="${i}" ${p.categorical ? "checked" : ""}> categorical classes (mode when coarsening)</label>
    <p class="small">Range ${fmt(p.stats.min)} – ${fmt(p.stats.max)}, ${p.stats.n.toLocaleString("en")} valid cells.</p></div></details>`).join("")
    + (st.pending.some((p) => !p.error) ? `<div class="acts"><button class="go" id="addLayers">Add ${st.pending.filter((p) => !p.error).length} layer(s)</button><button id="clearPending">Clear</button></div>` : st.pending.length ? `<button id="clearPending">Clear</button>` : "");
  $("pending").querySelectorAll("[data-k]").forEach((el) => (el.onchange = () => { const p = st.pending[+el.dataset.i]; p[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value; if (el.dataset.k === "factor") renderPending(); }));
  if ($("addLayers")) $("addLayers").onclick = addLayers;
  if ($("clearPending")) $("clearPending").onclick = () => { st.pending = []; renderPending(); };
}
function addLayers() {
  const ok = st.pending.filter((p) => !p.error); if (!ok.length) return; const msgs = [];
  if ($("mode").value === "new") { P.grid = T.gridFrom(ok[0].t, +$("maxc").value || 600000); P.grid.epsg = ok[0].t.epsg; P.layers = {}; P.lte = []; P.synthetic = false; P._demoLayers = false; P.notice = "Own data";
    st.overlay = null; st.view = "classes"; $("mode").value = "add"; }
  ok.forEach((p) => {
    if ((p.t.epsg || 0) !== (P.grid.epsg || 0)) { msgs.push(`${p.name}: CRS EPSG:${p.t.epsg} differs from the project (EPSG:${P.grid.epsg}); reproject with gdalwarp -t_srs EPSG:${P.grid.epsg}`); return; }
    let f = p.factor;
    if (f === "__new__") { f = slug(p.newId); if (!P.library.factors[f]) {
        const spec = p.categorical ? { type: "categorical", scale: 1, default: 0, scores: {} } : { type: "linear_increasing", params: [+p.stats.p05.toPrecision(4), +p.stats.p95.toPrecision(4)], params_status: "data_range_default" };
        if (p.categorical) [...new Set(Array.from(p.t.data).filter((v) => v === v))].slice(0, 30).forEach((c) => (spec.scores[c] = 0.5));
        P.library.factors[f] = { name: p.newId.replace(/_/g, " "), unit: "", dimension: "agricultural_relevance", keywords: [p.newId.replace(/_/g, " ")], membership: {} };
        Object.keys(P.library.objectives).forEach((o) => (P.library.factors[f].membership[o] = clone(spec))); }
      if (p.addTo && P.library.objectives[p.addTo]) P.library.objectives[p.addTo].factors[f] = P.library.objectives[p.addTo].factors[f] || { expert_weight: null }; }
    const arr = T.toGrid(p.t, P.grid, p.categorical); let n = 0; for (const v of arr) if (v === v) n++;
    if (!n) { msgs.push(`${p.name}: no overlap with the project extent`); return; }
    P.layers[f + "|" + p.scenario] = arr; P._demoLayers = false; msgs.push(`${p.name} → ${fname(f)} (${p.scenario === "static" ? "static" : E.label(p.scenario)}), ${(100 * n / arr.length).toFixed(0)} % of grid covered`);
  });
  st.pending = []; E.load(P); renderPending(); renderAll(); $("gridinfo").textContent = msgs.join(" · ");
}
$("files").onchange = (e) => readFiles(e.target.files);
const drop = $("drop"); ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => readFiles(e.dataTransfer.files));
function renderLayers() {
  $("layers").innerHTML = Object.keys(P.layers).sort().map((k) => { const [f, sc] = k.split("|"), s = G.stats(E.raw(f, sc));
    return `<tr><td>${esc(fname(f))}</td><td>${esc(sc === "static" ? "static" : E.label(sc))}</td><td class="n">${(100 * s.n / E.n).toFixed(0)}</td><td class="n">${s.n ? fmt(s.min) + " – " + fmt(s.max) : "–"}</td><td><button class="small" data-view="${esc(k)}">View</button> <button class="small" data-del="${esc(k)}">Remove</button></td></tr>`; }).join("");
  $("layers").querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => { st.view = "layer:" + b.dataset.view; buildView(); drawMain(); }));
  $("layers").querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { E.removeLayer(b.dataset.del); P._demoLayers = false; renderAll(); }));
  $("gridinfo").textContent = $("gridinfo").textContent || `Project grid: ${P.grid.ncols} × ${P.grid.nrows} cells, ${fmt(P.grid.res)} ${P.grid.epsg >= 4000 && P.grid.epsg < 5000 ? "°" : "m"}, EPSG:${P.grid.epsg}.`;
}
$("ptsFile").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const txt = await f.text(); const pts = [];
  try { if (/\.(geo)?json$/i.test(f.name)) JSON.parse(txt).features.forEach((ft) => { if (ft.geometry && ft.geometry.type === "Point") pts.push([...ft.geometry.coordinates, ft.properties && ft.properties.land_use]); });
    else { const rows = txt.trim().split(/\r?\n/), h = rows[0].toLowerCase().split(/[,;]/).map((x) => x.trim()), xi = h.findIndex((x) => x === "x" || x === "lon" || x === "longitude"), yi = h.findIndex((x) => x === "y" || x === "lat" || x === "latitude"), li = h.indexOf("land_use");
      if (xi < 0 || yi < 0) throw new Error("need columns x,y or lon,lat"); rows.slice(1).forEach((r) => { const c = r.split(/[,;]/); pts.push([+c[xi], +c[yi], li >= 0 ? c[li] : ""]); }); }
    P.lte = pts.map(([x, y, lu]) => [Math.floor((P.grid.y0 - y) / P.grid.res), Math.floor((x - P.grid.x0) / P.grid.res), lu || "", ""]).filter(([r, c]) => r >= 0 && c >= 0 && r < P.grid.nrows && c < P.grid.ncols);
    $("ptsMsg").textContent = `${P.lte.length} of ${pts.length} points fall inside the project grid.`; drawMain();
  } catch (err) { $("ptsMsg").textContent = "Could not read points: " + err.message; } };

/* ---------------------------------------------------------------- settings */
function renderSettings() {
  $("sTitle").value = P.title || ""; $("sSub").value = P.subtitle || ""; $("sNotice").value = P.notice || "";
  $("sScn").innerHTML = P.scenarios.map((s, i) => `<tr><td><code>${esc(s.id)}</code></td><td><input type="text" data-sc="${i}" data-k="label" value="${esc(s.label || "")}"></td><td><input type="text" data-sc="${i}" data-k="period" value="${esc(s.period || "")}"></td><td>${s.id === "baseline" ? "" : `<button class="small" data-delsc="${i}">Delete</button>`}</td></tr>`).join("");
  $("sScn").querySelectorAll("input").forEach((el) => (el.onchange = () => { P.scenarios[+el.dataset.sc][el.dataset.k] = el.value; renderAll(); }));
  $("sScn").querySelectorAll("[data-delsc]").forEach((b) => (b.onclick = () => { const id = P.scenarios[+b.dataset.delsc].id; P.scenarios.splice(+b.dataset.delsc, 1); Object.keys(P.layers).filter((k) => k.endsWith("|" + id)).forEach((k) => E.removeLayer(k)); renderAll(); }));
  if (!P.library.objectives[$("sObj").value]) $("sObj").dataset.v = st.objective;
  $("sObj").innerHTML = Object.entries(P.library.objectives).map(([k, o]) => `<option value="${esc(k)}">${esc(o.title)}</option>`).join(""); $("sObj").value = $("sObj").dataset.v || st.objective;
  renderObjEditor();
}
function renderObjEditor() {
  const k = $("sObj").value, o = P.library.objectives[k]; if (!o) return; $("sObj").dataset.v = k;
  $("sObjTitle").value = o.title || ""; $("sKw").value = (o.keywords || []).join(", ");
  const facs = Object.keys(P.library.factors).filter((f) => f !== "lulc" && !(P.library.factors[f].dimension === "feasibility" && !(f in o.factors)) && !(P.library.factors[f].derived_from));
  $("sFac").innerHTML = facs.map((f) => { const inObj = f in o.factors, sp = (P.library.factors[f].membership || {})[k] || (P.library.factors[f].membership || {}).default || { type: "identity" };
    const par = sp.type === "categorical" ? Object.entries(sp.scores || {}).map(([a, b]) => `${a}:${b}`).join(", ") : (sp.params || []).join(", ");
    return `<tr><td><input type="checkbox" data-use="${esc(f)}" ${inObj ? "checked" : ""} aria-label="use ${esc(fname(f))}"></td><td><input type="text" data-name="${esc(f)}" value="${esc(fname(f))}">${E.hasLayer(f, "baseline") ? "" : '<span class="small bad">no data</span>'}</td>
      <td><input type="number" step="0.1" min="0" data-w="${esc(f)}" value="${inObj && o.factors[f].expert_weight != null ? o.factors[f].expert_weight : ""}" placeholder="equal" ${inObj ? "" : "disabled"}></td>
      <td><select data-type="${esc(f)}">${MEMB.map((m) => `<option ${m === sp.type ? "selected" : ""}>${m}</option>`).join("")}</select></td><td><input type="text" data-par="${esc(f)}" value="${esc(par)}" placeholder="${sp.type === "categorical" ? "class:score, …" : "a, b (, c, d)"}"></td></tr>`; }).join("");
  const mem = (f) => { const F = P.library.factors[f]; F.membership = F.membership || {}; F.membership[k] = F.membership[k] || clone(F.membership.default || { type: "identity" }); return F.membership[k]; };
  $("sFac").querySelectorAll("[data-use]").forEach((el) => (el.onchange = () => { const f = el.dataset.use; if (el.checked) o.factors[f] = { expert_weight: null }; else delete o.factors[f]; renderObjEditor(); renderAll(false); }));
  $("sFac").querySelectorAll("[data-name]").forEach((el) => (el.onchange = () => { P.library.factors[el.dataset.name].name = el.value; renderAll(false); }));
  $("sFac").querySelectorAll("[data-w]").forEach((el) => (el.onchange = () => { const f = el.dataset.w; o.factors[f].expert_weight = el.value === "" ? null : +el.value; delete (st.weights[k] || {})[f]; renderAll(false); }));
  $("sFac").querySelectorAll("[data-type]").forEach((el) => (el.onchange = () => { const m = mem(el.dataset.type); m.type = el.value; if (m.type === "categorical") m.scores = m.scores || {}; m.params_status = "user"; renderObjEditor(); renderAll(false); }));
  $("sFac").querySelectorAll("[data-par]").forEach((el) => (el.onchange = () => { const m = mem(el.dataset.par);
    if (m.type === "categorical") { m.scores = {}; el.value.split(",").forEach((kv) => { const [a, b] = kv.split(":").map((x) => x.trim()); if (a !== undefined && b !== undefined && b !== "") m.scores[a] = +b; }); m.scale = Math.max(1, ...Object.values(m.scores)); }
    else m.params = el.value.split(",").map((x) => +x.trim()).filter((x) => !Number.isNaN(x));
    m.params_status = "user"; renderAll(false); }));
}
$("sObj").onchange = renderObjEditor;
$("sObjTitle").onchange = () => { P.library.objectives[$("sObj").value].title = $("sObjTitle").value; renderAll(false); };
$("sKw").onchange = () => { P.library.objectives[$("sObj").value].keywords = $("sKw").value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean); };
$("sTitle").oninput = () => { P.title = $("sTitle").value; renderHeader(); };
$("sSub").oninput = () => { P.subtitle = $("sSub").value; renderHeader(); };
$("sNotice").oninput = () => { P.notice = $("sNotice").value; renderHeader(); };
$("addScn").onclick = () => { const id = slug($("newScn").value); if (!id || P.scenarios.some((s) => s.id === id)) { $("saveMsg").textContent = "Give a new, unique id."; return; }
  const m = /^ssp(\d)(\d)(\d)$/.exec(id); P.scenarios.push({ id, label: m ? `SSP${m[1]}-${m[2]}.${m[3]}` : $("newScn").value, period: "" }); $("newScn").value = ""; renderAll(); };
$("addObj").onclick = () => { const id = slug($("newObj").value); if (!id || P.library.objectives[id]) { $("saveMsg").textContent = "Give a new, unique objective id."; return; }
  const src = $("sObj").value; P.library.objectives[id] = { ...clone(P.library.objectives[src]), title: $("newObj").value, keywords: [$("newObj").value.toLowerCase()] };
  Object.values(P.library.factors).forEach((F) => { if (F.membership && F.membership[src]) F.membership[id] = clone(F.membership[src]); });
  $("newObj").value = ""; $("sObj").dataset.v = id; renderAll(); };
$("save").onclick = saveProject;
$("saveIdentity").onclick = async () => { P.title = $("sTitle").value.trim() || "SuitLTE AI"; P.subtitle = $("sSub").value.trim(); P.notice = $("sNotice").value; $("sTitle").value = P.title; renderHeader(); $("identityMsg").textContent = "Saving…"; await saveProject(); $("identityMsg").textContent = $("saveMsg").textContent; };
$("exportCfg").onclick = () => { const c = configOf(P); delete c._demoLayers; c.layer_files = []; download("project.config.json", JSON.stringify(c, null, 1), "application/json"); $("saveMsg").textContent = "Commit this file beside index.html in your repository; list GeoTIFFs in layer_files to load them at start-up."; };
$("exportAll").onclick = () => { const c = configOf(P); c.layers = {}; Object.keys(P.layers).forEach((k) => { const [f, sc] = k.split("|"); c.layers[k] = G.encodeLayer(E.raw(f, sc)); }); download("geoai-lte-project.json", JSON.stringify(c), "application/json"); };
$("importFile").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const c = JSON.parse(await f.text()); if (c.layers && Object.keys(c.layers).length) { P = { ...applyConfig(P, c), layers: c.layers, lte: c.lte || [] }; P._demoLayers = false; } else P = applyConfig(P, c); start(P); $("saveMsg").textContent = "Project imported."; } catch (err) { $("saveMsg").textContent = "Not a valid project file: " + err.message; } };
$("resetAll").onclick = () => { try { localStorage.removeItem(CFG_KEY); } catch (e) { /* ignore */ } start(demo()); $("saveMsg").textContent = "Demo project restored."; };

/* ---------------------------------------------------------------- boot */
function renderHeader() { const title = String(P.title || "").trim() || "SuitLTE AI"; $("title").textContent = title; $("subtitle").textContent = P.subtitle ?? "Spatial suitability and research prioritisation for long-term experiments"; $("notice").textContent = P.notice || ""; document.title = title; }
function renderAll(settingsToo = true) { E.load(P); renderHeader(); buildExplore(); update(); renderLayers(); if (settingsToo) renderSettings(); if (conv) { conv.lib = P.library; conv.scenarios = P.scenarios; conv.engine = E; syncPlanBox(); } }
function demo() { const p = clone({ ...window.DEMO_PROJECT, layers: undefined }); p.layers = window.DEMO_PROJECT.layers; p._demoLayers = true; return p; }
function start(p) { P = p; E = new G.Engine(P); conv = new A.Conversation(P.library, P.scenarios, E); st.overlay = null; st.view = "classes"; st.weights = {};
  st.objective = P.library.objectives.degradation ? "degradation" : Object.keys(P.library.objectives)[0]; $("chat").innerHTML = "";
  addMsg("agent", "Hello. Ask me a research question, for example “Where should erosion-mitigation LTEs go under SSP5-8.5?”. I will propose a plan from the factor library, and nothing runs until you approve it. Type “help” for commands."); renderAll(); }
(async () => { let p = demo(); p = await loadRepoConfig(p); p = await loadSaved(p); start(p);
  const tab = (location.hash || "").slice(1); const b = document.querySelector(`.tabs button[data-tab="${tab}"]`); if (b) b.click();
  if (/demo-chat/.test(location.search)) { await sendMsg("Identify research hotspots for cover-crop experiments under changing drought conditions."); await sendMsg("double the weight of aridity"); await sendMsg("run"); } })();
const ro = new ResizeObserver(() => { if (st.last) { drawMain(); } }); ro.observe($("mapbox"));
window.__geoai = { sendMsg, readFiles, addLayers, st, P: () => P, E: () => E, conv: () => conv, renderAll, start, demo, configOf, $, cfg, update, buildExplore, paint, rampColour, catColour, pal, geom };
}
