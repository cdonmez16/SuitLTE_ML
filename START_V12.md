# SuitLTE AI V12 — GIS workspace

## Publish on the existing SuitLTE_ML GitHub repository
The supplied index.html embeds all eight core scripts and the demo dataset, so the main application no longer depends on separate JavaScript or data folders loading correctly. Replace the repository-root index.html with this file (not a nested site/index.html). Keep any existing project.config.json and its custom data files. Commit, then check Settings > Pages, main / (root). Once deployment succeeds, hard-refresh the public page. Guided mode: https://cdonmez16.github.io/SuitLTE_ML/#learn

For the simplest update, upload ONLY the bundled index.html. The GitHub ZIP also contains the original editable scripts, data and documentation. These copies are provided for development; edits to them do not alter the bundled index until it is rebuilt. The optional self-test uses js/selftest.js. For custom repository datasets, project.config.json and the referenced files are still needed.

## Local use
Open site/index.html in the Web Edition, or use `python3 -m http.server 8092 -d site` from the extracted Web Edition folder and visit http://localhost:8092/#learn.

## Workspace
The horizontal green/white eight-step learning ribbon is restored. The GIS ribbon opens working modules: Project settings, Map, Data import, Analysis, Scenarios, ML, Agent and Export. Guided steps have a contents pane, map view, parameters and collapsible results. Expert map supports zoom, pan, full extent and cell identification. The agent remains on the right. The default agent is rule-based. Existing MCDA and live RF calculations are retained; datasets are synthetic and RF learns MCDA, not independent observations.

The core scripts are embedded in index.html to prevent missing script path errors. External optional fonts may fall back to system fonts. Live GitHub deployment and real browser-origin persistence have not been verified in this environment.
