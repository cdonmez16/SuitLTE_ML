# GeoAI-LTE Explorer V3 — Guided Learning

## Open in one minute
1. Extract the ZIP. Open the `site` folder and double-click `index.html`.
2. Select **Guided learning · 8 steps** at the top. The original interface remains available under **Expert Explorer**.
3. If browser restrictions interfere, open Terminal in the extracted repository (type `cd `, drag the folder into Terminal, then Enter), run `python3.12 -m http.server 8080 -d site`, and open `http://localhost:8080/#learn`. Keep Terminal open. If port 8080 is already occupied use 8081 instead.

## Upgrade an existing website
The site-only ZIP contains the entire `site` folder. Merge it with the existing `site` folder, replacing matching application files. Back up your existing site and any local `project.config.json` or custom data first. The update does not contain a `project.config.json` and does not overwrite that file. Do not delete custom raster files. Use the same GitHub Pages deployment workflow as before; no new repository is necessary if you already have one. For a workshop share the deployed page URL ending in `/#learn`.

## Suggested 15–20 minute exercise
1. Question: choose erosion mitigation. Ask why research sites matter.
2. Data: switch slope and precipitation; discuss their units and relevance.
3. Standardise: select slope, change its lower/upper thresholds, apply, and restore. These are illustrative assumptions.
4. Weight: increase erosion weight. Compare reference and current score maps, then reset if desired.
5. Combine: click a coloured cell. Inspect each contribution and the final score. Export the GeoTIFF.
6. Climate: compare SSP1-2.6 and SSP5-8.5 with baseline; explain the fixed class scale and the difference map.
7. ML: compare the fixed, precomputed Random Forest snapshot with the expert-derived target. Discuss why high agreement is not independent validation.
8. Agent: send the example question, inspect the proposed objective, scenario and factors, refine if necessary and type `run` in the Agent tab. The original agent is rule-based by default.

## Your own data
Switch to Expert Explorer → Data to register your GeoTIFFs. Use Settings to configure factor definitions. Guided Learning reads the active project, so its live steps use the same inputs and weights. Back up/export your project before resetting it. The ML snapshot always uses the bundled synthetic baseline, not your data. Train a new model in QGIS/Python if required.

## Scientific limits
The teaching data are synthetic. The original scientific engine, agent, data importer, QGIS and ArcGIS components are unchanged. The new ML snapshot is a separate demonstration: 60-tree Random Forest, equal-weight erosion-mitigation MCDA target, feasibility gate disabled, arable domain retained, 20×20-cell spatial blocks with every fourth diagonal block group held out (5,620 training / 1,690 test cells). Rebuild using `python scripts/build_guided_ml.py`. The result is not validation against measured outcomes. No live browser RF training is included. Scenario comparisons hold static layers constant. Confirm data units, weights and membership rules before scientific use.

## Testing
Original JavaScript engine reference tests and agent parser/conversation tests passed. All eight guided steps were exercised in Chromium with the actual scripts loaded inline because direct navigation was blocked in the test environment. Threshold edit/reset and weight changes were verified against calculated scores; climate switching and agent approval were exercised. Original browser self-test passed all 19 checks including custom GeoTIFF import. Real GitHub hosting and Safari/macOS execution were not independently tested here.

V5: guided active-button contrast and scoped tab handling; expanded offline agent phrasing and actions. Open site/index.html or serve site on a new local port.
