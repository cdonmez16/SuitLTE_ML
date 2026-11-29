/* End-to-end self-test of the Explorer UI (open index.html?selftest). Results are written to <pre id="selftest">. */
(async () => {
  const H = window.__geoai, T = window.GeoTIFFLite, out = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 50 && !(H && H.P()); i++) await wait(100);
  const ok = (name, cond, info) => out.push(`${cond ? "PASS" : "FAIL"} ${name}${info ? " – " + info : ""}`);
  const chat = () => [...document.querySelectorAll("#chat .msg.agent")].map((d) => d.textContent);
  if (/cfgtest/.test(location.search)) {
    const P = H.P(); const pre = document.createElement("pre"); pre.id = "selftest";
    pre.textContent = JSON.stringify({ title: P.title, scenarios: P.scenarios.map((s) => s.label), grid: P.grid, layers: Object.keys(P.layers).sort(), demo: !!P._demoLayers,
      used: H.E().check("degradation", "ssp245").used, score_cells: Array.from(H.E().score({ objective: "degradation", scenario: "ssp245" })).filter((v) => v === v).length });
    document.body.appendChild(pre); return;
  }
  try {
    await H.sendMsg("Map erosion mitigation priorities under SSP5-8.5");
    ok("agent proposes plan", H.conv().plan && H.conv().q.objective === "erosion_mitigation" && /Plan:/.test(chat().pop()));
    await H.sendMsg("also SSP1-2.6"); ok("follow-up edit", H.conv().q.scenarios.join() === "ssp126,ssp585");
    await H.sendMsg("exclude slope"); ok("exclusion", H.conv().q.factors_exclude.join() === "slope");
    await H.sendMsg("run"); ok("approve and run", /Executed: prioritise/.test(chat().pop()) && H.st.objective === "erosion_mitigation" && H.st.weights.erosion_mitigation.slope === 0);
    await H.sendMsg("robust hotspots across all scenarios"); ok("clarification asked", document.querySelectorAll("#options button").length >= 5);
    document.querySelectorAll("#options button")[1].click(); await wait(50);
    ok("clarification answered", H.conv().q.objective === "degradation" && H.conv().plan && !H.conv().pending);
    await H.sendMsg("run"); ok("robust hotspots executed", /Robust hotspots:/.test(chat().pop()) && H.st.view === "agent");
    await H.sendMsg("Map soil carbon priorities under SSP2-4.5"); ok("unavailable scenario blocked", H.conv().pending && H.conv().pending[0] === "scenario");
    // settings: add scenario + rename
    const P = H.P(); H.$("newScn").value = "ssp245"; H.$("addScn").click();
    ok("scenario added", P.scenarios.some((s) => s.id === "ssp245" && s.label === "SSP2-4.5"));
    const inp = document.querySelector('#sScn input[data-sc="0"][data-k="label"]'); inp.value = "1981–2010 reference"; inp.dispatchEvent(new Event("change"));
    ok("scenario renamed", P.scenarios[0].label === "1981–2010 reference" && document.querySelector('#scn button').textContent === "1981–2010 reference");
    await H.sendMsg("Map soil carbon priorities under SSP2-4.5"); ok("agent sees new scenario", H.conv().q.scenarios.join() === "ssp245");
    // upload a GeoTIFF on the project grid for the new scenario
    const E = H.E(), ero = E.raw("erosion", "static"), dbl = Float32Array.from(ero, (v) => v * 1.5);
    const f1 = new File([T.write(dbl, P.grid)], "erosion_ssp245.tif", { type: "image/tiff" });
    await H.readFiles([f1]); ok("upload parsed + guessed", H.st.pending.length === 1 && H.st.pending[0].factor === "erosion" && H.st.pending[0].scenario === "ssp245");
    H.addLayers(); ok("layer added", !!P.layers["erosion|ssp245"] && document.querySelectorAll("#layers tr").length > 20);
    // new factor from upload, used in an objective
    const nit = Float32Array.from(ero, (v, i) => (v === v ? (i % 97) : NaN));
    await H.readFiles([new File([T.write(nit, P.grid)], "nitrate_leaching.tif")]);
    H.st.pending[0].addTo = "degradation"; H.addLayers();
    ok("new factor created", !!P.library.factors.nitrate_leaching && "nitrate_leaching" in P.library.objectives.degradation.factors && E.check("degradation", "baseline").used.includes("nitrate_leaching"));
    // edit membership in settings
    H.$("sObj").value = "degradation"; H.$("sObj").dispatchEvent(new Event("change"));
    const par = document.querySelector('#sFac input[data-par="nitrate_leaching"]'); par.value = "10, 80"; par.dispatchEvent(new Event("change"));
    ok("membership edited", JSON.stringify(P.library.factors.nitrate_leaching.membership.degradation.params) === "[10,80]");
    // title + export config
    H.$("sTitle").value = "My course project"; H.$("sTitle").dispatchEvent(new Event("input"));
    ok("title changed", document.getElementById("title").textContent === "My course project");
    const cfg = H.configOf(P); ok("config exportable", cfg.title === "My course project" && cfg.scenarios.length === 4 && !cfg.layers);
    // new project from a geographic raster
    const g = { nrows: 60, ncols: 80, res: 0.25, x0: 0, y0: 60, epsg: 4326 }, d = Float32Array.from({ length: 4800 }, (_, i) => (i % 80) / 8);
    H.$("mode").value = "new"; await H.readFiles([new File([T.write(d, g)], "aridity.tif")]); H.addLayers();
    ok("new geographic project", H.P().grid.epsg === 4326 && H.P().grid.ncols === 80 && !!H.P().layers["aridity|static"]);
    const area = H.E().areas(window.GeoAI.classify(H.E().score({ objective: "drought_adaptation", scenario: "baseline" }))).reduce((a, r) => a + r.km2, 0);
    ok("geographic areas", area > 0, Math.round(area) + " km²");
  } catch (e) { out.push("FAIL exception – " + e.message + " " + (e.stack || "").split("\n")[1]); }
  const pre = document.createElement("pre"); pre.id = "selftest"; pre.textContent = out.join("\n") + `\nSUMMARY ${out.filter((x) => x.startsWith("PASS")).length}/${out.length}`; document.body.appendChild(pre);
})();
