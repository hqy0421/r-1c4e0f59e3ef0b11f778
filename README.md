# RouteLoom

RouteLoom packages a local field archive into independently loadable reading pages. The workbench shows which modules each page needs, stages the children of the current branch, and issues a reading edition only after observing delivery and opening the selected pages. Catalogue prefixes can additionally carry **volume reading frames (分册阅览框)**: independent ESM modules that apply to a whole register or fascicle subtree and present their own ledger alongside every applicable page, including nested frames at several prefix levels.

## Volume reading frames

A frame is declared in the catalogue document under `frames` (also accepted as `readingFrames`, `volumeFrames`, `fascicleFrames` or `panes`):

```json
{
  "prefix": "/survey/transects",
  "entry": "transect-frame",
  "title": "Transect sheet frame",
  "order": 2,
  "description": "Nested frame for transect sheets and the Peg plan."
}
```

- `prefix` must be an existing catalogue route; the frame applies to that route and every descendant (segment-aware containment, so `/survey` never matches `/surveying`).
- `entry` names an independent chunk source `chunks/<entry>.mjs`, emitted and content-hashed by `scripts/build.mjs` through the same pipeline as page chunks. The module exports `readFrame(specimen, context)` and may additionally/alternatively export the page contract `readPage(specimen)`; `context` carries `{ path, prefix, frame, ... }`.
- `FrameCatalog` (`catalog/frames.mjs`) resolves the frames for a path top-down: shallowest prefix first, then `order`, then id. The sample declares two levels on the featured deep link — `survey-frame` at `/survey` and `transect-frame` at `/survey/transects` for `/#/survey/transects/peg-book` — and `sources-frame` plus `folio-frame` on `/#/sources/folios/leaf-stations`. `/` has no frames, so the cold load still requests only `cover`.

Runtime semantics live in `navigation/frames.mjs` (`FrameHost`/`FramePane`):

- **Joint presentation and deep links.** `RouteNavigator.open` loads the page module first, then `FrameHost.present(path)` loads and materializes **every** applicable frame (all prefix levels) through the shared `ArchiveLoader` with the `readFrame` reader. The page is committed, history is written and the view renders only after the whole frame set resolves; a fresh deep link therefore waits for every level. Frame views are normalized with the same strict table validation as page tables and are attached to the materialized page as `page.frames`; `desk/frame-view.mjs` renders them in `[data-frame]` panels (`data-frame-id`, `data-frame-prefix`, `data-frame-entry`, `data-frame-ready`).
- **Same-volume reuse.** A committed frame id keeps its live `FramePane` across page turns while its prefix still applies; the pane object and its loaded module are reused (the loader also deduplicates in-flight and caches modules). The browser probe verifies the survey pane identity across `/survey/levels` ↔ `/survey` Back/Forward with an empty exit log.
- **Cross-volume exit.** When the wanted set no longer contains a mounted frame (leaving its prefix lineage), `FrameHost` disposes that pane with code `prefix-exit`, removes it from the active map and records `{ id, prefix, entry, code, reason, disposed, at }` in `host.exits`; `dispose()` on the desk writes `host-dispose` records. The Network ledger's **Frame lifecycle** panel shows active chips and the exit log.
- **Slow old branch.** `FrameHost` keeps a monotonic `generation`; `RouteNavigator` also passes its navigation ticket as `isCurrent`. A late `present()` from an older branch resolves to `null` after a newer presentation has committed, so it never installs frames, updates the current page, writes history or marks its visit opened — the old visit is journaled `superseded` and the new branch stays usable. `tests/frame-feature.test.mjs` exercises this with a deferred frame import at both the host and navigator level.

Publishing verifies frame requests end to end:

- `ArchiveManifest.allocation(paths)` unions page closures **and** frame closures into one module graph, tags frame rows with `kind: 'frame'`/`frameId`/`framePrefix`, attributes each frame to the selected pages inside its prefix subtree, and reports `frameBytes` separately. Shared-byte accounting stays scoped to page-kind rows so the existing budget invariant is unchanged.
- `SessionEvidence.page(path)` includes the frame entries and their closures when matching server receipts against Resource Timing samples; a frame without paired delivery surfaces as `unconfirmed-module` (the admission tests and the loopback end-to-end test cover a missing frame receipt and a full nested-frame issue).
- `compileEdition` writes `edition.frames` (`id`, `prefix`, `title`, `entry`, `file`, `imports`) and marks frame assets in `edition.assets`. `IssuedDirectory` (`release/reader.mjs`) validates every published frame module and its closure and offers `framesForPath(path)` in lineage order; `EditionReadingRoom.framePlan(path)` plus `open(path, materialized, frames)` present frames in the issued room, and `ReadingDesk.openIssued` loads them through the same evidence-backed loader with edition-turn cancellation between awaits.

## Run locally on Windows

Use Node.js 22.13 or newer and Chrome or another Chromium browser. The project has no npm dependencies. From this directory in PowerShell run:

```powershell
npm ci
npm run build
npm test
npm run test:browser
npm start
```

Open http://127.0.0.1:4172/ in Chromium. The server binds to loopback. Set `PORT` before starting to choose a different port. The tests require the built tree. The Chromium probe launches a temporary local server and browser profile. It uses installed Chrome by default. Set `CHROMIUM` to the full executable path to use Edge or another Chromium install. The probe writes raw CDP events selected for script responses, Resource Timing entries and the server's request receipts to `.local/chromium-evidence.json`. Set `ROUTELOOM_EVIDENCE` to choose a different output.

## Read and publish a sample edition

1. Open **Survey register** in the catalogue and select **Child imports**. Apply limits or retain two parallel imports, then select **Stage children**. Expand the batch request evidence to compare planned closure sizes with observed browser requests.
2. At **Release desk**, keep **Field archive** selected and select **Level reductions**. Try issuing the edition. The gate holds it until that page is opened, even if its module completed during staging.
3. Open **Level reductions**. Its module comes from the existing import. Follow the parent trail or use browser Back and Forward. In **Network ledger**, check the lifecycle records and the requests for the survey module and its shared math.
4. Issue the same selection at **Release desk**. Download the manifest or open the issued sheet. The published reading room uses the approved directory, including the nearest published parent and only published previous/next pages. The edition manifest lists the volume frames attached to the selected pages, and the issued sheet renders the same frame panels as the live reader.

The sample is a synthetic catalogue of a June 1932 survey. It includes 18 stations and 24 manuscript slips, with computed traverses, reduced levels, bearings, physical folio coverage and witness concordances. Deep-link to `/#/survey/transects/peg-book` to view the peg plan, its two shared dependencies and **both** applicable frames (the Survey volume frame and the nested Transect sheet frame); `/#/sources/folios/leaf-stations` similarly mounts the Sources volume frame and the Folio concordance frame. Reads and releases are held in memory for the current local session.

## Entry points and evidence

- `desk/main.mjs` starts the browser workbench, `navigation/lifecycle.mjs` opens a route and `navigation/loader.mjs` calls browser `import()` on the built URL.
- `catalog/frames.mjs` (with the `catalog/frame.mjs` singular alias) declares and resolves prefix-attached frames; `navigation/frames.mjs` (re-exported by `navigation/frame-host.mjs`) implements `FrameHost`, `FramePane` and `materializeFrameView`; `desk/frame-view.mjs` renders the frame stack and lifecycle panel.
- `scripts/build.mjs` emits content-named ESM files and a catalogue manifest under `build/`, including every `catalogue.frames` entry. The chunk sources use single-line relative static imports to express shared dependencies.
- `server/start.mjs` starts the production loopback entry. Session endpoints under `/runs/{session}/` include `chunks`, `receipts`, `review`, `issue` and `editions`.
- `release/admission.mjs` compares readings and paired delivery evidence against the requested edition (page and frame closures alike). `release/edition.mjs` compiles `edition.frames`; `release/reader.mjs` validates them and `release/reading-room.mjs` consumes the issued manifest.
- `tests/unit.test.mjs` covers the baseline archive pipeline and `tests/frame-feature.test.mjs` covers frame resolution, reuse/exit, stale-branch concurrency, allocation/evidence/admission and the issued edition end to end. `tests/chromium.mjs` drives the real workbench and asserts the frame requests, nested deep-link readiness and reuse/exit state in Chromium.
- Browser timestamps are relative to the navigation time origin. Server request timestamps use the server's monotonic clock. Compare overlaps within one clock. The probe adds a controlled response delay to observe overlap reliably and asserts the corresponding requests on both surfaces.

This local workbench accepts browser timing and visit records from its own client for a single build and reading session. It is intended for operator review on one machine. Session records and editions expire and restarting the server clears them.
