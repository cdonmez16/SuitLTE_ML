/* GeoAI-LTE Explorer – conversational GIS agent (browser port of geoai_toolbox.agent.parser / planner / conversation).
   Rule-based, offline. Optional LLM interpretation fills the same structured query (see llmParse). Nothing is executed
   until the user approves the plan. */
(function (root) {
  "use strict";
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const has = (re, t) => new RegExp(re).test(t);
  const DOMAIN = [["grassland|pasture|meadow|grazing|permanent grass", "grassland"], ["orchard|vineyard|olive|permanent crop", "permanent_crops"], ["arable|cropland|cereal|cover[\\s\\-]?crop|catch crop|tillage", "arable"]];
  const NUM = { double: 2, twice: 2, triple: 3, halve: 0.5, half: 0.5 };
  const SSP_MENTION = /\bssp\s*\d(?:[\s\-–]*\d\.?\d)?|\bssp\d{3}\b|\brcp\s*\d\.?\d/g;
  const INTENTS = ["prioritise", "compare_scenarios", "robust_hotspots", "weight_sensitivity", "compare_mcda_ml", "multi_objective", "describe_factors"];

  function scenarioPatterns(scenarios) {
    const pats = [], ssp = {};
    scenarios.forEach((sc) => {
      const texts = new Set([sc.id, sc.label || sc.id, ...(sc.aliases || [])]), alts = [];
      texts.forEach((x) => { if (!x) return; alts.push(esc(String(x).toLowerCase()));
        const m = /ssp\s*(\d)[\s\-–]*(\d)\.?(\d)/.exec(String(x).toLowerCase());
        if (m) { alts.push(`ssp\\s*${m[1]}[\\s\\-–]*${m[2]}\\.?${m[3]}`, `ssp${m[1]}${m[2]}${m[3]}`); ssp[sc.id] = [+m[1], +(m[2] + m[3])]; } });
      if (sc.id === "baseline") alts.push("baseline", "current", "present", "today", "historic\\w*", "reference");
      pats.push([sc.id, [...new Set(alts)].join("|")]);
    });
    const firsts = {}; Object.entries(ssp).forEach(([id, [a]]) => (firsts[a] = (firsts[a] || []).concat(id)));
    Object.entries(firsts).forEach(([a, ids]) => { if (ids.length === 1) pats.push([ids[0], `\\bssp\\s*${a}\\b(?![\\s\\-–]*\\d)`]); });
    const ids = Object.keys(ssp);
    if (ids.length) { const lo = ids.reduce((x, y) => (ssp[y][1] < ssp[x][1] ? y : x)), hi = ids.reduce((x, y) => (ssp[y][1] > ssp[x][1] ? y : x));
      pats.push([hi, "high[\\s\\-]emission|worst[\\s\\-]case|rcp\\s*8\\.?5"], [lo, "low[\\s\\-]emission|optimistic|sustainab\\w* pathway|rcp\\s*2\\.?6"]); }
    return pats;
  }
  function keywordIndex(lib) {
    const idx = [];
    Object.entries(lib.factors).forEach(([f, v]) => [...(v.keywords || []), (v.name || f).toLowerCase()].forEach((kw) => idx.push([kw.toLowerCase(), f])));
    idx.sort((a, b) => b[0].length - a[0].length);
    return idx;
  }
  function findFactors(text, lib, idx) {
    const hits = []; (idx || keywordIndex(lib)).forEach(([kw, f]) => { if (!hits.includes(f) && new RegExp("\\b" + esc(kw) + "\\b").test(text)) hits.push(f); });
    return hits;
  }
  function parse(query, lib, scenarios) {
    const t = " " + query.toLowerCase().replace(/’/g, "'") + " ";
    const ids = scenarios.map((s) => s.id), pats = scenarioPatterns(scenarios);
    const q = { query_text: query, intent: "prioritise", objective: null, secondary_objective: null, scenarios: [], domain: null, factors_exclude: [],
      factors_focus: [], weight_multipliers: {}, hotspot_quantile: 0.9, climate_lambda: 0, lte_overlay: true, unresolved: [], parser: "rules" };
    let sc = [];
    pats.forEach(([id, p]) => { if (p && new RegExp(p).test(t) && !sc.includes(id)) sc.push(id); });
    for (const m of t.matchAll(SSP_MENTION)) { const frag = " " + m[0] + " ";
      if (!pats.some(([, p]) => p && new RegExp(p).test(frag))) { q.unresolved.push(`BLOCKING: requested scenario '${m[0].trim()}' not available (available: ${scenarios.map((s) => s.label || s.id).join(", ")})`); break; } }
    const fut = has("future|changing (climate|drought|conditions|temperature|precipitation|aridity)|climate change|by 2100|end of (the )?century|2081|projected", t);
    const allSc = has("(across|all|different|multiple|several|both)\\s+(the\\s+)?(climate\\s+)?scenarios|robust|persistent", t);
    const futures = ids.filter((i) => i !== "baseline");
    if (allSc) sc = ids.slice(); else if (fut && !sc.some((s) => s !== "baseline")) sc = sc.concat(futures);
    if (!sc.length) sc = [ids[0]];
    q.scenarios = ids.filter((i) => sc.includes(i));
    let best = null, bs = 0;
    Object.entries(lib.objectives).forEach(([k, o]) => { let s = 0; (o.keywords || []).forEach((kw) => { if (new RegExp("\\b" + esc(kw.toLowerCase()) + "\\b").test(t)) s += kw.split(" ").length + 0.01 * kw.length; }); if (s > bs) { bs = s; best = k; } });
    const defObj = lib.objectives.production ? "production" : Object.keys(lib.objectives)[0];
    q.objective = best || defObj;
    if (!best) q.unresolved.push(`objective not stated – defaulted to '${defObj}' (please confirm)`);
    for (const [re, d] of DOMAIN) if (has(re, t)) { q.domain = d; break; }
    if (q.domain === "grassland" && ["erosion_mitigation", "drought_adaptation"].includes(q.objective) && !has("erosion|drought|cover", t) && lib.objectives.production) q.objective = "production";
    if (has("\\b(random forest|machine learning|ml|rf)\\b", t) && has("compar|versus|vs\\.?|against|differ", t)) q.intent = "compare_mcda_ml";
    else if (has("weight", t) && has("chang|sensitiv|influenc|vary|varying|perturb|robust", t) && !has("\\b(double|triple|halve|increase|decrease|reduce)\\b", t)) q.intent = "weight_sensitivity";
    else if (has("robust|persistent|consistent(ly)?|across (all |different |the )?(climate )?scenarios|regardless of", t)) q.intent = "robust_hotspots";
    else if (has("multi[\\s\\-]?objective|trade[\\s\\-]?off|both production and degradation|production and degradation|dual|combined priorit|integrated priorit", t) && lib.objectives.production && lib.objectives.degradation) { q.intent = "multi_objective"; q.objective = "production"; q.secondary_objective = "degradation"; }
    else if (has("compar|versus|vs\\.?|change between|shift|transition", t) && q.scenarios.length > 1) q.intent = "compare_scenarios";
    else if (has("which factors|what factors|list (the )?factors|describe (the )?factors", t)) q.intent = "describe_factors";
    else if (q.scenarios.length > 1 && has("under changing", t)) q.intent = "compare_scenarios";
    if (q.intent === "prioritise" && q.scenarios.length > 1) {
      const explicit = pats.filter(([, p]) => p && new RegExp(p).test(t)).map(([id]) => id);
      const keep = q.scenarios.filter((s) => explicit.includes(s)); q.scenarios = keep.length ? keep : q.scenarios.filter((s) => s !== "baseline");
    }
    if (q.intent === "compare_scenarios" && !q.scenarios.includes("baseline") && ids.includes("baseline")) q.scenarios.unshift("baseline");
    if (has("changing (climate|drought|conditions|temperature|precipitation|aridity)|climate[\\s\\-]change|emerging|climate[\\s\\-]relevan", t) && q.scenarios.some((s) => s !== "baseline")) q.climate_lambda = 0.3;
    const idx = keywordIndex(lib);
    for (const m of t.matchAll(/(?:exclud\w*|without|ignor\w*|remov\w*|drop\w*)\s+(?:the\s+)?([a-z\s\-]+?)(?:\s+(?:factor|layer|variable)s?)?(?:[,.;]| and | under | for |$)/g))
      findFactors(" " + m[1] + " ", lib, idx).forEach((f) => { if (!q.factors_exclude.includes(f)) q.factors_exclude.push(f); });
    for (const m of t.matchAll(/(double|triple|halve|increase|decrease|reduce|more|less)\s+(?:the\s+)?(?:weight|importance)?\s*(?:of|on|to)?\s*(?:the\s+)?([a-z\s\-]+?)(?:\s+weight)?(?:\s+by\s+(\d+)\s*%)?(?:[,.;]| and | under | for |$)/g)) {
      const fs = findFactors(" " + m[2] + " ", lib, idx); if (!fs.length) continue;
      const v = m[1], pct = m[3]; const mult = v in NUM ? NUM[v] : ["increase", "more"].includes(v) ? 1 + (pct ? +pct / 100 : 0.5) : 1 - (pct ? +pct / 100 : 0.5);
      q.weight_multipliers[fs[0]] = Math.round(Math.max(mult, 0.05) * 1000) / 1000;
    }
    q.factors_focus = findFactors(t, lib, idx).filter((f) => !q.factors_exclude.includes(f) && f !== "lulc");
    const mq = /top\s+(\d{1,2})\s*(%|percent)/.exec(t); if (mq) q.hotspot_quantile = Math.round((1 - +mq[1] / 100) * 1000) / 1000;
    q.lte_overlay = !has("without (existing )?lte|no lte", t);
    return q;
  }

  /* ---------------- planner (factor recommendation + steps) ---------------- */
  function plan(q, lib, engine) {
    const o = lib.objectives[q.objective], facs = Object.keys(o.factors).filter((f) => !q.factors_exclude.includes(f));
    const base = {}; facs.forEach((f) => (base[f] = (o.factors[f] || {}).expert_weight));
    const src = facs.every((f) => base[f] != null) ? "expert" : "equal (placeholder)";
    const w = {}; facs.forEach((f) => (w[f] = (q.absolute_weights?.[f] ?? (base[f] == null ? 1 : +base[f])) * (q.weight_multipliers[f] || 1)));
    const s = Object.values(w).reduce((a, b) => a + b, 0) || 1;
    const rec = facs.map((f) => ({ id: f, name: (lib.factors[f] || {}).name || f, weight: w[f] / s, membership: ((engine && engine.spec(f, q.objective)) || {}).type || "?" }));
    const warnings = [], blocking = [];
    q.unresolved.forEach((u) => (u.startsWith("BLOCKING") ? blocking : warnings).push(u.replace("BLOCKING: ", "")));
    if (engine) q.scenarios.forEach((sc) => { const c = engine.check(q.objective, sc, q.factors_exclude);
      if (!c.used.length) blocking.push(`no data for objective '${o.title}' under ${engine.label(sc)} – upload layers in the Data tab`);
      else if (c.missing.length) warnings.push(`${engine.label(sc)}: no layer for ${c.missing.map((f) => (lib.factors[f] || {}).name || f).join(", ")} – skipped`);
      if (c.staticInFuture.length && sc !== "baseline") warnings.push(`${engine.label(sc)}: ${c.staticInFuture.length} static layers held constant`); });
    if (q.absolute_weights) warnings.push("user-edited weights used"); else if (src.startsWith("equal")) warnings.push("expert weights not set – equal weights used");
    const steps = { prioritise: ["validate inputs", "fuzzy MCDA priority map"], compare_scenarios: ["validate inputs", "score every scenario", "class transitions and hotspot dynamics"],
      robust_hotspots: ["validate inputs", "score scenarios × 10 Dirichlet weight draws", "robust = top quantile in ≥ 80 % of runs"],
      weight_sensitivity: ["validate inputs", "20 Dirichlet weight draws", "rank stability and hotspot overlap"],
      multi_objective: ["validate inputs", "score both objectives", "dual-priority map"], describe_factors: ["list factors"],
      compare_mcda_ml: ["validate inputs", "MCDA map (Random Forest comparison runs in the Python/QGIS toolbox)"] }[q.intent];
    if (q.intent === "compare_mcda_ml") warnings.push("Random Forest training is not available in the browser; use the Python CLI or the QGIS plugin");
    return { query: q, factors: rec, weights: w, steps, warnings: [...new Set(warnings)], blocking };
  }

  /* ---------------- conversation ---------------- */
  const APPROVE = /^\s*(yes|y|ok|okay|run|run it|go|go ahead|approve|approved|execute|do it|start)\b/i, CANCEL = /^\s*(no|n|cancel|stop|reset|start over|clear|new question)\b/i;
  const HELP = /^\s*(help|\?|what can you do|commands)\s*$/i;
  const EDIT = /^\s*(also|add|and|but|now|then|exclude|remove|drop|without|use|only|instead|switch|change|make|set|double|triple|halve|increase|decrease|reduce|include|compare|same|what if|try|plus|with|for|under|show)\b/i;
  const INTENT_WORDS = [["compare_scenarios", "compar|transition|shift|change between"], ["robust_hotspots", "robust|persistent|across (all )?scenarios"], ["weight_sensitivity", "sensitiv|weights? (uncertain|influen)"],
    ["compare_mcda_ml", "random forest|machine learning|\\bml\\b|\\brf\\b"], ["multi_objective", "multi[\\s\\-]?objective|trade[\\s\\-]?off|dual|both objectives"], ["prioritise", "\\bmap\\b|prioriti[sz]e|single map|just (the )?map"]];
  const HELP_TEXT = "Ask a research question, e.g. “Where are erosion-mitigation priorities under SSP5-8.5?”. Then refine it: “also SSP1-2.6”, “exclude slope”, “use grassland”, “double the weight of erosion”, “top 5 %”, “switch to degradation”, “compare with baseline”, “which factors?”, “why?”. Type “run” to execute, “reset” to start again.";

  function Conversation(lib, scenarios, engine) { this.lib = lib; this.scenarios = scenarios; this.engine = engine; this.q = null; this.plan = null; this.pending = null; this.history = []; }
  Conversation.prototype._say = function (reply, options, result) {
    const out = { reply, options: options || [], plan: this.plan, ready: !!(this.plan && !this.plan.blocking.length && !this.pending), result };
    this.history.push(["agent", reply]); return out;
  };
  Conversation.prototype.label = function (id) { const s = this.scenarios.find((x) => x.id === id); return s ? s.label || id : id; };
  Conversation.prototype.replan = function () {
    this.plan = plan(this.q, this.lib, this.engine);
    const blockScen = this.q.unresolved.find((u) => u.startsWith("BLOCKING"));
    if (blockScen) { this.pending = ["scenario", this.scenarios.map((s) => s.id)];
      return this._say(blockScen.replace("BLOCKING: ", "") + ". Which scenario should I use instead?", this.scenarios.map((s) => ({ id: s.id, label: s.label || s.id }))); }
    if (this.q.unresolved.some((u) => u.includes("objective not stated"))) { this.pending = ["objective", Object.keys(this.lib.objectives)];
      return this._say("Which research objective do you mean?", Object.entries(this.lib.objectives).map(([k, o]) => ({ id: k, label: o.title }))); }
    this.pending = null;
    return this._say(this.summary() + (this.plan.blocking.length ? "\n\nBlocked: " + this.plan.blocking.join("; ") : "\n\nType “run” to execute, or refine the plan."));
  };
  Conversation.prototype.summary = function () {
    const q = this.q, p = this.plan, top = p.factors.slice().sort((a, b) => b.weight - a.weight).slice(0, 5);
    const L = [`Plan: ${q.intent.replace(/_/g, " ")} · ${this.lib.objectives[q.objective].title}${q.secondary_objective ? " vs " + this.lib.objectives[q.secondary_objective].title : ""}`,
      `Scenarios: ${q.scenarios.map((s) => this.label(s)).join(", ")} · domain: ${q.domain || "objective default"}${q.climate_lambda ? ` · climate-relevance λ=${q.climate_lambda}` : ""}${q.hotspot_quantile !== 0.9 ? ` · hotspots: top ${Math.round(100 * (1 - q.hotspot_quantile))} %` : ""}`,
      "Main factors: " + top.map((r) => `${r.name} (${r.weight.toFixed(2)})`).join(", ")];
    if (q.factors_exclude.length) L.push("Excluded: " + q.factors_exclude.map((f) => (this.lib.factors[f] || {}).name || f).join(", "));
    if (Object.keys(q.weight_multipliers).length) L.push("Weight changes: " + Object.entries(q.weight_multipliers).map(([k, v]) => `${(this.lib.factors[k] || {}).name || k} ×${v}`).join(", "));
    L.push("Steps: " + p.steps.join(" → "));
    if (p.warnings.length) L.push("Note: " + p.warnings.slice(0, 3).join(" | "));
    return L.join("\n");
  };
  Conversation.prototype.applyEdit = function (text) {
    const before = JSON.stringify(this.q), t = " " + text.toLowerCase() + " ", q = this.q, n = parse(text, this.lib, this.scenarios);
    const explicit = scenarioPatterns(this.scenarios).filter(([, p]) => p && new RegExp(p).test(t)).map(([id]) => id);
    if (explicit.length) q.scenarios = /\b(also|add|plus|and)\b|\bcompare\s+(with|against|to)\b/.test(t) ? this.scenarios.map((s) => s.id).filter((i) => q.scenarios.includes(i) || explicit.includes(i)) : this.scenarios.map((s) => s.id).filter((i) => explicit.includes(i));
    if (/all (the )?scenarios|every scenario/.test(t)) q.scenarios = this.scenarios.map((s) => s.id);
    n.unresolved.filter((u) => u.startsWith("BLOCKING")).forEach((u) => { q.unresolved = q.unresolved.filter((x) => !x.startsWith("BLOCKING")).concat([u]); });
    if (/switch|instead|objective|change to|focus on/.test(t) && !n.unresolved.some((u) => u.includes("objective not stated"))) { q.objective = n.objective; q.factors_exclude = q.factors_exclude.filter((f) => f in this.lib.objectives[q.objective].factors); }
    for (const [intent, pat] of INTENT_WORDS) if (new RegExp(pat).test(t)) { q.intent = intent; if (intent === "multi_objective" && this.lib.objectives.degradation) { q.objective = "production"; q.secondary_objective = "degradation"; } break; }
    if (q.intent === "compare_scenarios" && !q.scenarios.includes("baseline") && this.scenarios.some((s) => s.id === "baseline")) q.scenarios.unshift("baseline");
    if (n.domain) q.domain = n.domain;
    if (/all agricultural|any land use|default domain/.test(t)) q.domain = null;
    n.factors_exclude.forEach((f) => { if (!q.factors_exclude.includes(f)) q.factors_exclude.push(f); });
    for (const m of t.matchAll(/(?:include|add back|keep|re-?include)\s+(?:the\s+)?([a-z\s\-]+?)(?:[,.;]| again| back|$)/g)) {
      const hit = findFactors(" " + m[1] + " ", this.lib); q.factors_exclude = q.factors_exclude.filter((f) => !hit.includes(f)); }
    Object.assign(q.weight_multipliers, n.weight_multipliers);
    if (/(reset|equal) weights/.test(t)) { q.weight_multipliers = {}; delete q.absolute_weights; }
    if (n.hotspot_quantile !== 0.9) q.hotspot_quantile = n.hotspot_quantile;
    const ml = /(?:lambda|λ|climate[\s\-]relevance(?: weight)?)\s*(?:=|to|of)?\s*(0?\.\d+|1(?:\.0)?|0)/.exec(t);
    if (ml) q.climate_lambda = +ml[1]; else if (n.climate_lambda && q.scenarios.some((s) => s !== "baseline")) q.climate_lambda = n.climate_lambda;
    if (/no climate|without climate/.test(t)) q.climate_lambda = 0;
    return JSON.stringify(q) !== before;
  };
  Conversation.prototype.send = async function (text, run) {
    this.history.push(["user", text]); let t = text.trim();
    t = t.replace(/^(?:please\s+|could you\s+|can you\s+|i would like you to\s+)/i, "").replace(/^leave out\s+/i,"exclude ").replace(/^take out\s+/i,"exclude ").replace(/^give (.+?) more (?:weight|importance)[?.!]?$/i,"increase the weight of $1").replace(/^give (.+?) less (?:weight|importance)[?.!]?$/i,"decrease the weight of $1").replace(/^contrast\s+/i,"compare ").replace(/^what happens if we\s+/i,"");
    if (/^(what is|what does|how does|explain)\s+(mcda|fuzzy|random forest|agentic gis)/i.test(t)) { const k=t.toLowerCase(); return this._say(k.includes("mcda")?"MCDA combines comparable 0–1 criterion scores using normalised weights, then applies eligibility rules. Weights reflect human judgement.":k.includes("fuzzy")?"Fuzzy standardisation converts each raw measurement into a gradual 0–1 relevance score using configured thresholds.":k.includes("random forest")?"Random Forest learns from training examples. Here it emulates an expert-derived MCDA target; agreement is not independent validation. Train it in QGIS or Python.":"Agentic GIS translates a question into a bounded workflow for human review and execution. This browser agent uses rules by default."); }
    if (/^(what changed|summari[sz]e (the )?(last )?results|interpret (the )?(map|results)|explain (the )?(map|results))[?.!]?$/i.test(t)) return this._say(this.lastResult ? this.lastResult + "\nInterpretation: these are modelled research priorities, not observed outcomes. Compare scenarios with the same criteria and weights; high priority is not proof of site feasibility." : "Run an approved analysis first. I can then summarise its calculated outputs.");
    if (/^(what data|which data|what is missing|check inputs|check data)[?.!]?$/i.test(t)&&this.q) {const lines=this.q.scenarios.map(sc=>{const c=this.engine.check(this.q.objective,sc,this.q.factors_exclude);return this.label(sc)+": "+c.used.length+" usable criteria; missing layers: "+(c.missing.join(", ")||"none")+"; missing membership: "+(c.nospec.join(", ")||"none");});return this._say(lines.join("\n"));}
    if (HELP.test(t)) return this._say(HELP_TEXT);
    if (CANCEL.test(t)) { this.q = this.plan = this.pending = null; this.lastResult=null; return this._say("Cleared. What would you like to analyse?"); }
    if (this.pending) { const [kind, opts] = this.pending; let pick = null;
      if (/^\d+$/.test(t) && +t >= 1 && +t <= opts.length) pick = opts[+t - 1];
      opts.forEach((o) => { const lab = (kind === "objective" ? this.lib.objectives[o].title : this.label(o)).toLowerCase();
        if (t.toLowerCase() === o.toLowerCase() || t.toLowerCase().includes(o.toLowerCase()) || t.toLowerCase().includes(lab) || lab === t.toLowerCase()) pick = o; });
      if (pick) return this.choose(pick); }
    if (APPROVE.test(t) && /^(yes|y|ok|okay|run|run it|go|go ahead|approve|approved|execute|do it|start)[.!]?$/i.test(t)) {
      if (this.pending) return this._say("Please answer the open question first.");
      if (!this.plan) return this._say("There is no plan yet. Ask a research question first.");
      if (this.plan.blocking.length) return this._say("The plan cannot run yet: " + this.plan.blocking.join("; "));
      const res = run ? await run(this.plan) : null; this.lastResult=res?.text||null; return this._say(res && res.text ? res.text : "Done.", [], res);
    }
    if (this.plan && /^\s*(why|explain|how did you)/i.test(t)) {
      const o = this.lib.objectives[this.q.objective];
      return this._say(`I chose “${o.title}” because your wording matched its keywords (${(o.keywords || []).slice(0, 6).join(", ")}). Intent “${this.q.intent}” sets the steps: ${this.plan.steps.join(", ")}. Factors, membership functions and weights come from the project's factor library, not from me.${this.q.climate_lambda ? " You referred to changing conditions, so the projected change signal gets weight λ = " + this.q.climate_lambda + "." : ""}`);
    }
    if (this.plan && /which factors|what factors|list (the )?factors|factors\??$/i.test(t)) return this._say("Factors used: " + this.plan.factors.map((r) => `${r.name} [${r.membership}, w=${r.weight.toFixed(2)}]`).join("; "));
    if (this.plan && EDIT.test(t)) { if (!this.applyEdit(t)) return this._say("I could not see what to change. " + HELP_TEXT); return this.replan(); }
    if (this.plan && /^(what|how|why)\b/i.test(t) && !/where|hotspot|priorit|compar|scenario|erosion|drought|carbon/i.test(t)) return this._say("I can explain the plan, list factors, change weights, compare scenarios or identify hotspots. I cannot answer unrestricted scientific questions offline. Try a more specific request or enable an optional language model in Settings.");
    this.q = (this.llm && (await this.llm(t, this.lib, this.scenarios))) || parse(t, this.lib, this.scenarios);
    return this.replan();
  };
  Conversation.prototype.choose = function (id) {
    if (!this.pending || !this.q) return this._say("Nothing to choose right now.");
    const [kind] = this.pending;
    if (kind === "objective") { this.q.objective = id; this.q.unresolved = this.q.unresolved.filter((u) => !u.includes("objective not stated")); }
    else { this.q.scenarios = this.q.intent === "prioritise" ? [id] : this.scenarios.map((s) => s.id).filter((i) => i === id || i === "baseline"); this.q.unresolved = this.q.unresolved.filter((u) => !u.startsWith("BLOCKING")); }
    this.pending = null; return this.replan();
  };
  Conversation.prototype.setField = function (field, value) {
    if (!this.q) return this._say("No plan to edit.");
    if (field === "intent" && !INTENTS.includes(value)) return this._say("Unknown analysis type.");
    this.q[field] = value; this.q.unresolved = this.q.unresolved.filter((u) => !u.startsWith("BLOCKING") && !u.includes("objective not stated"));
    if (field === "objective") this.q.factors_exclude = this.q.factors_exclude.filter((f) => f in this.lib.objectives[value].factors);
    this.pending = null; return this.replan();
  };

  /* ---------------- optional LLM interpretation (experimental, untested in the build environment) ----------------
     cfg = {provider:"anthropic"|"openai", url, model, key}. The model may only return the structured-query JSON; unknown
     objectives/factors/scenarios are rejected and the rule-based parser is used instead. The key stays in this browser. */
  function llmParser(cfg) {
    return async function (text, lib, scenarios) {
      try {
        const prompt = `Return ONLY JSON with keys intent (one of ${INTENTS.join(", ")}), objective (one of ${Object.keys(lib.objectives).join(", ")}), scenarios (array, subset of ${scenarios.map((s) => s.id).join(", ")}), domain (arable|grassland|permanent_crops|agricultural|null), factors_exclude (factor ids from ${Object.keys(lib.factors).join(", ")}), weight_multipliers (object factor id -> number), hotspot_quantile (0.5-0.99), climate_lambda (0-1). Question: ${text}`;
        let body, url, headers = { "content-type": "application/json" };
        if (cfg.provider === "anthropic") { url = "https://api.anthropic.com/v1/messages"; headers["x-api-key"] = cfg.key; headers["anthropic-version"] = "2023-06-01"; headers["anthropic-dangerous-direct-browser-access"] = "true";
          body = { model: cfg.model, max_tokens: 600, messages: [{ role: "user", content: prompt }] }; }
        else { url = cfg.url.replace(/\/$/, "") + "/chat/completions"; if (cfg.key) headers.authorization = "Bearer " + cfg.key; body = { model: cfg.model, temperature: 0, messages: [{ role: "user", content: prompt }] }; }
        const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) }); const j = await r.json();
        const raw = cfg.provider === "anthropic" ? j.content[0].text : j.choices[0].message.content, d = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
        if (!lib.objectives[d.objective] || !INTENTS.includes(d.intent) || !(d.scenarios || []).length || d.scenarios.some((s) => !scenarios.some((x) => x.id === s))) return null;
        if ((d.factors_exclude || []).concat(Object.keys(d.weight_multipliers || {})).some((f) => !lib.factors[f])) return null;
        const q = parse(text, lib, scenarios); Object.assign(q, { intent: d.intent, objective: d.objective, scenarios: d.scenarios, domain: d.domain || null, factors_exclude: d.factors_exclude || [],
          weight_multipliers: d.weight_multipliers || {}, hotspot_quantile: d.hotspot_quantile || 0.9, climate_lambda: d.climate_lambda || 0, parser: "llm:" + cfg.provider });
        q.unresolved = q.unresolved.filter((u) => u.startsWith("BLOCKING")); return q;
      } catch (e) { return null; }
    };
  }

  const api = { parse, plan, scenarioPatterns, Conversation, llmParser, HELP_TEXT, INTENTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.GeoAIAgent = api;
})(typeof window !== "undefined" ? window : globalThis);
