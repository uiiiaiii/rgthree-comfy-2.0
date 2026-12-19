# Controller maintenance and product regression

This directory contains the repeatable product regression suites for the rgthree-comfy-2.0
Fast Muter / Fast Bypasser / Fast Groups Muter / Fast Groups Bypasser subgraph fixes.

## Running

1. Start ComfyUI and make sure `http://127.0.0.1:8188` is reachable. Override with `COMFYUI_URL`.
2. Build the browser test modules: `python .\__build__.py` (without `--no-tests`).
3. Run all suites: `node tests/product/run.mjs`

Individual suites:

- `node tests/product/unit.mjs` — in-browser unit assertions for promoted rows, legacy labels,
  compatibility helpers, group discovery and controller restrictions.
- `node tests/product/core-controllers.mjs` — four controllers, Vue DOM switches, restrictions,
  mode reflection, sorting/filtering.
- `node tests/product/subgraph-refresh.mjs` — subgraph promotion, reload/F5, cross-graph groups,
  real mouse drag membership updates.
- Skip a suite with `--skip-unit`, `--skip-core` or `--skip-subgraph`.

The runner uses an isolated headless Edge/Chrome profile (`tests/product/cdp.mjs`) and never
touches the user's desktop browser state. Set `EDGE_PATH` when Edge is installed elsewhere.

## Final build

Before delivering, run `python .\__build__.py --no-tests` again so `web/comfyui/tests` and
`web/comfyui/testing` are removed from the production bundle.

## Frontend compatibility boundary

`src_web/comfyui/comfy_compat.ts` is the single place that reads/writes ComfyUI frontend internals
used by the controllers:

- graph node/subgraph collections (`_nodes`, `nodes`, `subgraphs`)
- native widget locators (`_widget`, `widgetId`, `widget.name`)
- promoted subgraph host projection (`resolvePromotedTarget`, `getWidgetFromSlot`,
  `_subgraphSlot`, `rebuildInputWidgetBindings`, `renameInput`)
- geometry measurement (`updateArea`, `recomputeInsideNodes`, `_measuredPos`)
- workflow tracking and refresh signals (`captureCanvasState`, `graphChanged`)

When upgrading the ComfyUI frontend, inspect this file first and run the product suites before
shipping. `graph.change` and property/mode observers remain guarded compatibility hooks; the
controller refresh paths also listen to the official `graphChanged` broadcast.
