# SuitLTE AI V11
Spatial suitability and research prioritisation for long-term experiments.

## Start locally
From this extracted folder, run `python3 -m http.server 8090 -d site`, then open http://localhost:8090/#learn. No additional libraries are required.

## Teaching sequence
Question → Criteria → Transform → Expert panel → Overlay → Scenarios → Machine learning → Agent.

In Machine learning, use baseline training and 1,000 cells / 24 trees first. Change one parameter at a time. The experiment comparison table retains completed runs while the ML panel remains open; it resets on leaving or rebuilding the panel. Held-out metrics measure reproduction of MCDA, not field validation. Maps show the selected prediction scenario. Default data are synthetic.

## GitHub Pages
Use the separate GitHub ZIP. Upload extracted contents (index.html, js, data and documentation) to the root of your repository. Settings → Pages → Deploy from a branch → main → / (root). Do not upload private data or API keys.

## Rename the application
Open Expert Explorer → Settings → Application / project name. Edit the name and subtitle, then click Save name and project settings. Reload using the same browser and address to see your saved name. To publish the name for all visitors, download project.config.json from Settings and commit it alongside index.html in the GitHub repository. Existing locally saved settings may override the published default; use a fresh browser profile to check the public default.
