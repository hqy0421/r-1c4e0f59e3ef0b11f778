import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ArchiveManifest } from '../catalog/manifest.mjs';
import {
  FrameCatalog, createFrameCatalog,
  FrameRegistry, VolumeFrameCatalog,
} from '../catalog/frames.mjs';
import { Frame as FrameSingular } from '../catalog/frame.mjs';
import { readSpecimen } from '../catalog/specimen.mjs';
import { VisitJournal } from '../evidence/journal.mjs';
import { ArchiveLoader } from '../navigation/loader.mjs';
import { RouteNavigator } from '../navigation/lifecycle.mjs';
import { materializePage } from '../navigation/reader.mjs';
import {
  FrameHost, FramePane, materializeFrameView, ReadingFrameHost,
} from '../navigation/frames.mjs';
import { FrameHost as FrameHostAlias } from '../navigation/frame-host.mjs';
import { examineEdition } from '../release/admission.mjs';
import { EditionShelf } from '../release/edition.mjs';
import { EditionReadingRoom } from '../release/reading-room.mjs';
import { createDeskServer } from '../server/router.mjs';
import '../desk/frame-view.mjs'; // parser/import smoke for the browser view module

const root = new URL('../', import.meta.url);
const loadJSON = async file => JSON.parse(await readFile(new URL(file, root)));
const document = await loadJSON('build/manifest.json');
const manifest = new ArchiveManifest(document);
const specimen = readSpecimen(await loadJSON('sample/specimen.json'));
const moduleFor = async id => import(new URL('build/chunks/' + manifest.graph.asset(id).file, root));
const target = path => manifest.tree.get(path).entry;
const loopback = 'http://127.0.0.1:4172/runs/sample/chunks/';

function fastLoader(overrides = {}) {
  return new ArchiveLoader(manifest, loopback, async url => {
    const id = manifest.assetForResource(url, loopback).id;
    if (overrides[id]) return overrides[id](id);
    return moduleFor(id);
  });
}

function materials(paths) {
  const visits = paths.map((path, i) => ({
    path, entry: target(path), status: 'opened', initial: 'cold', start: i * 10, finish: i * 10 + 5,
  }));
  const assets = manifest.allocation(paths).rows;
  const timings = assets.map(asset => ({
    file: asset.file, id: asset.id, decoded: asset.bytes, start: 1, end: 3,
  }));
  const receipts = assets.map(asset => ({
    file: asset.file, status: 200, finished: true, bytes: asset.bytes,
  }));
  return { visits, timings, receipts };
}

async function waitUntil(condition, label, limit = 5000) {
  const started = Date.now();
  while (Date.now() - started < limit) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for ' + label);
}

const generousLimits = { bytes: 2 ** 26, files: 512 };

test('frame catalogue resolves every applicable prefix level top-down', () => {
  const catalog = manifest.frameCatalog;
  assert.equal(catalog.size(), 4);
  assert.ok(catalog instanceof FrameCatalog);
  assert.equal(FrameSingular, FrameCatalog);
  assert.equal(FrameRegistry, FrameCatalog);
  assert.equal(VolumeFrameCatalog, FrameCatalog);
  assert.equal(FrameHostAlias, FrameHost);
  assert.equal(ReadingFrameHost, FrameHost);
  assert.deepEqual(catalog.forPath('/').map(frame => frame.id), []);
  assert.deepEqual(catalog.forPath('/survey').map(frame => frame.id), ['survey-frame']);
  assert.deepEqual(catalog.forPath('/survey/transects').map(frame => frame.id),
    ['survey-frame', 'transect-frame']);
  assert.deepEqual(catalog.forPath('/survey/transects/peg-book').map(frame => frame.id),
    ['survey-frame', 'transect-frame']);
  assert.deepEqual(catalog.forPath('/survey/levels').map(frame => frame.id), ['survey-frame']);
  assert.deepEqual(catalog.forPath('/sources').map(frame => frame.id), ['sources-frame']);
  assert.deepEqual(catalog.forPath('/sources/folios').map(frame => frame.id),
    ['sources-frame', 'folio-frame']);
  assert.deepEqual(catalog.forPath('/sources/folios/leaf-stations').map(frame => frame.id),
    ['sources-frame', 'folio-frame']);
  // Applicability is segment-aware: /surveying must not match /survey.
  assert.deepEqual(catalog.forPath('/surveying').map(frame => frame.id), []);
  assert.throws(() => catalog.get('missing'), /Unknown reading frame/);
});

test('frame catalogue orders nested attachments by depth then order and tolerates document aliases', () => {
  const synthetic = new FrameCatalog([
    { prefix: '/a', entry: 'alpha-frame', title: 'Alpha', order: 2 },
    { prefix: '/a', entry: 'beta-frame', title: 'Beta', order: 1 },
    { prefix: '/a/b', entry: 'gamma-frame', title: 'Gamma', order: 0 },
  ]);
  assert.deepEqual(synthetic.forPath('/a/b/c').map(frame => frame.id),
    ['beta-frame', 'alpha-frame', 'gamma-frame']);
  const aliased = createFrameCatalog({
    readingFrames: [
      { path: '/x', module: 'x-frame', label: 'X frame', key: 'x' },
    ],
  });
  const frame = aliased.forPath('/x/y')[0];
  assert.equal(frame.id, 'x');
  assert.equal(frame.prefix, '/x');
  assert.equal(frame.entry, 'x-frame');
  assert.equal(frame.title, 'X frame');
  assert.throws(() => new FrameCatalog([{ prefix: '/nope', entry: 'x-frame' }], manifest.tree),
    /Frame prefix is not a catalogue route/);
  assert.throws(() => new FrameCatalog([{ prefix: '/', entry: 'BadEntry' }]),
    /independent module/);
  assert.throws(() => new FrameCatalog([{ prefix: '/', entry: 'x-frame', id: 'BAD ID' }]),
    /Invalid reading frame identifier/);
});

test('all declared frame modules build, read and normalize through the frame contract', async () => {
  for (const frame of manifest.frameCatalog.frames) {
    const asset = manifest.graph.asset(frame.entry);
    const built = await readFile(new URL('build/chunks/' + asset.file, root));
    assert.equal(built.length, asset.bytes, frame.entry + ' chunk byte length');
    const module = await moduleFor(frame.entry);
    assert.equal(typeof module.readFrame, 'function', frame.entry + ' exports readFrame');
    const view = materializeFrameView(frame, module, specimen, {
      path: '/survey/transects/peg-book',
    });
    assert.equal(view.id, frame.id);
    assert.equal(view.prefix, frame.prefix);
    assert.equal(view.entry, frame.entry);
    assert.equal(view.title, frame.title);
    assert.equal(view.path, '/survey/transects/peg-book');
    assert.ok(view.summary.length > 0);
    assert.ok(view.metrics.length >= 1);
    assert.ok(view.sections.length >= 1);
    assert.ok(view.tables.length >= 1, frame.id + ' contributes a table');
    for (const table of view.tables) {
      assert.ok(table.columns.length > 0);
      for (const row of table.rows) assert.equal(row.length, table.columns.length);
    }
  }
  // A module implementing only the page contract is accepted as a fallback.
  const fallback = materializeFrameView(
    manifest.frameCatalog.get('survey-frame'),
    { readPage: () => ({ title: 'Page-only frame', summary: 's', metrics: [], sections: [], tables: [] }) },
    specimen,
  );
  assert.equal(fallback.title, 'Page-only frame');
  assert.throws(() => materializeFrameView(
    manifest.frameCatalog.get('survey-frame'), {}, specimen,
  ), /declares no readable frame/);
});

test('allocation unions frame closures, attributes frame pages and keeps shared page bytes stable', () => {
  const report = manifest.allocation([
    '/survey/transects/peg-book',
    '/sources/folios/leaf-stations',
  ]);
  assert.deepEqual(report.frames.map(frame => frame.id),
    ['survey-frame', 'transect-frame', 'sources-frame', 'folio-frame']);
  const byId = new Map(report.rows.map(row => [row.id, row]));
  for (const id of ['survey-frame', 'transect-frame', 'sources-frame', 'folio-frame']) {
    assert.equal(byId.get(id).kind, 'frame');
    assert.equal(byId.get(id).frameId, id);
  }
  assert.deepEqual(byId.get('survey-frame').pages,
    ['/survey/transects/peg-book']);
  assert.deepEqual(byId.get('transect-frame').pages,
    ['/survey/transects/peg-book']);
  assert.deepEqual(byId.get('sources-frame').pages,
    ['/sources/folios/leaf-stations']);
  assert.deepEqual(byId.get('folio-frame').pages,
    ['/sources/folios/leaf-stations']);
  // Frame bytes are reported separately and included in the total footprint.
  assert.equal(report.frameBytes,
    ['survey-frame', 'transect-frame', 'sources-frame', 'folio-frame']
      .reduce((sum, id) => sum + manifest.graph.asset(id).bytes, 0));
  assert.equal(report.bytes, report.rows.reduce((sum, row) => sum + row.bytes, 0));
  // The baseline shared-byte invariant for the three-page survey/sources cut
  // must not be perturbed by frame rows.
  const baseline = manifest.allocation(['/survey/levels', '/survey/transects', '/sources']);
  const math = baseline.rows.find(row => row.id === 'traverse-math');
  assert.equal(baseline.sharedBytes, math.bytes);
  assert.equal(baseline.sharedBytes,
    baseline.rows.filter(row => row.shared && row.kind === 'page')
      .reduce((sum, row) => sum + row.bytes, 0));
  // A prefix-only selection attributes the whole selected set to the frame.
  const surveyOnly = manifest.allocation(['/survey']);
  assert.deepEqual(surveyOnly.frames[0].pages, ['/survey']);
});

test('FrameHost mounts nested frames, reuses panes across same-prefix turns and exits across volumes', async () => {
  const host = new FrameHost({ manifest, loader: fastLoader(), specimen });
  const deep = await host.present('/survey/transects/peg-book', { reason: 'test' });
  assert.deepEqual(deep.frames.map(view => view.id), ['survey-frame', 'transect-frame']);
  assert.deepEqual(deep.panes.map(pane => pane.constructor), [FramePane, FramePane]);
  const surveyPane = deep.panes[0];
  assert.equal(host.active.get('survey-frame'), surveyPane);

  // Same volume, still under /survey: the survey pane is reused by identity;
  // the nested transect frame is no longer applicable and exits.
  const levels = await host.present('/survey/levels', { reason: 'test' });
  assert.deepEqual(levels.frames.map(view => view.id), ['survey-frame']);
  assert.equal(levels.panes[0], surveyPane);
  assert.equal(host.active.get('survey-frame'), surveyPane);
  assert.equal(surveyPane.disposed, false);
  const transectExit = host.exits.find(row => row.id === 'transect-frame');
  assert.ok(transectExit);
  assert.equal(transectExit.code, 'prefix-exit');
  assert.equal(transectExit.disposed, true);
  assert.equal(deep.panes[1].disposed, true);
  assert.equal(deep.panes[1].exitCode, 'prefix-exit');

  // Crossing into the Sources volume exits the survey frame and mounts the
  // two Sources frames in lineage order.
  const sources = await host.present('/sources/folios/leaf-stations', { reason: 'test' });
  assert.deepEqual(sources.frames.map(view => view.id), ['sources-frame', 'folio-frame']);
  assert.deepEqual([...host.active.keys()], ['sources-frame', 'folio-frame']);
  const surveyExit = host.exits.find(row => row.id === 'survey-frame');
  assert.equal(surveyExit.code, 'prefix-exit');
  assert.equal(surveyExit.disposed, true);
  assert.equal(surveyPane.disposed, true);
  assert.equal(surveyPane.exitCode, 'prefix-exit');

  // Re-entering the old volume mounts a fresh pane rather than reviving one;
  // leaving the Sources prefix exits its frames with a prefix-exit record.
  const back = await host.present('/survey', { reason: 'test' });
  assert.notEqual(back.panes[0], surveyPane);
  assert.equal(host.active.get('survey-frame').disposed, false);
  for (const id of ['sources-frame', 'folio-frame']) {
    const exit = host.exits.filter(row => row.id === id).at(-1);
    assert.equal(exit.code, 'prefix-exit');
    assert.equal(exit.disposed, true);
  }

  host.dispose();
  const finalSurveyExit = host.exits.filter(row => row.id === 'survey-frame').at(-1);
  assert.equal(finalSurveyExit.code, 'host-dispose');
  assert.equal(finalSurveyExit.disposed, true);
  assert.equal(host.active.size, 0);
  const snapshot = host.snapshot();
  assert.equal(snapshot.generation, 4);
  assert.equal(snapshot.presentations, 4);
});

test('a late old FrameHost presentation is dropped by the generation guard', async () => {
  let resolveSurveyFrame;
  const loader = fastLoader({
    'survey-frame': () => new Promise(resolve => { resolveSurveyFrame = resolve; }),
  });
  const host = new FrameHost({ manifest, loader, specimen });
  const oldBranch = host.present('/survey/transects/peg-book', { reason: 'old' });
  await waitUntil(() => loader.state('survey-frame') === 'loading', 'old frame load parked');
  // The old branch is parked waiting on the slow survey-frame module.
  assert.equal(loader.state('survey-frame'), 'loading');

  const newBranch = await host.present('/sources/folios/leaf-stations', { reason: 'new' });
  assert.deepEqual(newBranch.frames.map(view => view.id), ['sources-frame', 'folio-frame']);
  assert.deepEqual([...host.active.keys()], ['sources-frame', 'folio-frame']);

  resolveSurveyFrame(await moduleFor('survey-frame'));
  const late = await oldBranch;
  assert.equal(late, null);
  // The late old branch never installed its frames or wrote exit records for
  // panes it never committed.
  assert.equal(host.active.has('survey-frame'), false);
  assert.equal(host.active.has('transect-frame'), false);
  assert.deepEqual([...host.active.keys()], ['sources-frame', 'folio-frame']);
  assert.equal(host.snapshot().generation, 2);
  assert.deepEqual(host.exits.map(row => row.id), []);
});

test('RouteNavigator keeps the newer branch usable when an old frame branch resolves late', async () => {
  let resolveSurveyFrame;
  const loader = fastLoader({
    'survey-frame': () => new Promise(resolve => { resolveSurveyFrame = resolve; }),
  });
  const written = [];
  const history = { write: path => written.push(path) };
  const journal = new VisitJournal();
  const nav = new RouteNavigator({
    manifest, specimen, journal, loader, history, changed: () => {},
  });

  const slow = nav.open('/survey/transects/peg-book');
  await waitUntil(() => loader.state('survey-frame') === 'loading', 'slow branch reaching frames');
  assert.equal(loader.state('survey-frame'), 'loading');

  const fresh = await nav.open('/sources/folios/leaf-stations');
  assert.equal(fresh.path, '/sources/folios/leaf-stations');
  assert.deepEqual(fresh.frames.map(frame => frame.id), ['sources-frame', 'folio-frame']);
  assert.equal(nav.current.path, '/sources/folios/leaf-stations');
  assert.deepEqual([...nav.frames.active.keys()], ['sources-frame', 'folio-frame']);

  resolveSurveyFrame(await moduleFor('survey-frame'));
  assert.equal(await slow, null);

  assert.deepEqual(written, ['/sources/folios/leaf-stations']);
  assert.deepEqual(journal.snapshot().map(row => row.status), ['superseded', 'opened']);
  assert.equal(nav.current.path, '/sources/folios/leaf-stations');
  assert.deepEqual([...nav.frames.active.keys()], ['sources-frame', 'folio-frame']);
  nav.dispose();
});

test('sequential navigator turns reuse frames within a volume and exit them across volumes', async () => {
  const written = [];
  const history = { write: path => written.push(path) };
  const journal = new VisitJournal();
  const nav = new RouteNavigator({
    manifest, specimen, journal, loader: fastLoader(), history, changed: () => {},
  });
  const peg = await nav.open('/survey/transects/peg-book');
  assert.deepEqual(peg.frames.map(frame => frame.id), ['survey-frame', 'transect-frame']);
  const surveyPane = nav.frames.active.get('survey-frame');
  const transectPane = nav.frames.active.get('transect-frame');

  const levels = await nav.open('/survey/levels');
  assert.deepEqual(levels.frames.map(frame => frame.id), ['survey-frame']);
  assert.equal(nav.frames.active.get('survey-frame'), surveyPane);
  assert.equal(transectPane.disposed, true);

  const sources = await nav.open('/sources');
  assert.deepEqual(sources.frames.map(frame => frame.id), ['sources-frame']);
  assert.equal(surveyPane.disposed, true);
  assert.equal(nav.frames.active.has('transect-frame'), false);
  assert.equal(nav.frames.active.get('sources-frame').id, 'sources-frame');

  assert.deepEqual(written, [
    '/survey/transects/peg-book',
    '/survey/levels',
    '/sources',
  ]);
  assert.deepEqual(journal.snapshot().map(row => row.status), ['opened', 'opened', 'opened']);
  nav.dispose();
});

test('admission verifies frame delivery requests alongside page closures', () => {
  const paths = ['/survey/transects/peg-book'];
  const data = materials(paths);
  const draft = { paths, limits: generousLimits };
  const admitted = examineEdition(manifest, draft, data);
  assert.equal(admitted.admitted, true, JSON.stringify(admitted.issues));
  assert.deepEqual(admitted.frames.map(frame => frame.id),
    ['survey-frame', 'transect-frame']);
  assert.deepEqual(admitted.assets.filter(row => row.kind === 'frame').map(row => row.id),
    ['survey-frame', 'transect-frame']);
  assert.ok(admitted.frameBytes > 0);

  // Drop the Survey frame server receipt but keep its browser timing: the
  // frame closure must surface as an unconfirmed-module issue.
  const missingReceipt = structuredClone(data);
  missingReceipt.receipts.splice(
    missingReceipt.receipts.findIndex(row => row.file === manifest.graph.asset('survey-frame').file),
    1,
  );
  const held = examineEdition(manifest, draft, missingReceipt);
  assert.equal(held.admitted, false);
  const frameGap = held.issues.find(issue =>
    issue.code === 'unconfirmed-module' && issue.subject === 'survey-frame');
  assert.ok(frameGap, JSON.stringify(held.issues));

  // With neither receipt nor timing the frame is absent, still blocked.
  const absent = structuredClone(data);
  const frameFile = manifest.graph.asset('transect-frame').file;
  absent.receipts = absent.receipts.filter(row => row.file !== frameFile);
  absent.timings = absent.timings.filter(row => row.file !== frameFile);
  const absentDecision = examineEdition(manifest, draft, absent);
  assert.ok(absentDecision.issues.some(issue =>
    issue.code === 'unconfirmed-module' && issue.subject === 'transect-frame'));
});

test('issued edition carries frames and the published reading room resolves and presents them', async () => {
  const paths = ['/survey/transects/peg-book'];
  const shelf = new EditionShelf(manifest, 'frame-test');
  const { decision, edition } = shelf.issue({ paths, limits: generousLimits },
    materials(paths));
  assert.ok(decision.admitted);
  assert.deepEqual(edition.frames.map(frame => frame.id),
    ['survey-frame', 'transect-frame']);
  assert.equal(edition.frames[0].file, manifest.graph.asset('survey-frame').file);
  assert.deepEqual(edition.assets.filter(asset => asset.kind === 'frame')
    .map(asset => asset.id).sort(), ['survey-frame', 'transect-frame']);

  const room = new EditionReadingRoom(manifest, edition);
  assert.deepEqual(room.framePlan('/survey/transects/peg-book').map(frame => frame.id),
    ['survey-frame', 'transect-frame']);
  assert.deepEqual(room.framePlan('/survey/levels').map(frame => frame.id), ['survey-frame']);
  // This edition only published the Peg-plan branch frames; Sources frames are
  // not part of the issued directory even though the live catalogue has them.
  assert.deepEqual(room.framePlan('/sources').map(frame => frame.id), []);
  assert.deepEqual(room.framePlan('/').map(frame => frame.id), []);

  const pageEntry = room.target(paths[0]);
  const pageModule = await moduleFor(pageEntry.entry);
  const frames = [];
  for (const plan of room.framePlan(paths[0])) {
    frames.push(materializeFrameView(plan, await moduleFor(plan.entry), specimen, { path: paths[0] }));
  }
  const documentPage = materializePage(
    manifest.tree.get(paths[0]), pageModule, specimen, manifest.tree, frames,
  );
  const active = room.open(paths[0], documentPage, frames);
  assert.deepEqual(active.frames.map(frame => frame.id), ['survey-frame', 'transect-frame']);
  assert.equal(room.cursor.document.path, paths[0]);

  // A published edition whose frame module was stripped fails directory validation.
  const brokenEdition = structuredClone(edition);
  brokenEdition.assets = brokenEdition.assets.filter(asset => asset.id !== 'survey-frame');
  assert.throws(() => new EditionReadingRoom(manifest, brokenEdition),
    /Edition frame survey-frame is missing its module/);
});

test('loopback issue end-to-end delivers nested frame chunks and admits the edition', async t => {
  const server = await createDeskServer({
    directory: fileURLToPath(new URL('build/', root)), delay: 0,
  });
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const run = await fetch(origin + '/runs', { method: 'POST' }).then(r => r.json());
  const path = '/survey/transects/peg-book';
  const data = materials([path]);
  for (const row of data.timings) {
    const response = await fetch(origin + run.base + row.file);
    assert.equal(response.status, 200, row.id);
    assert.equal((await response.arrayBuffer()).byteLength, row.decoded);
  }
  const submitted = await fetch(origin + '/runs/' + run.session + '/issue', {
    method: 'POST',
    body: JSON.stringify({
      build: manifest.build,
      paths: [path],
      limits: generousLimits,
      visits: data.visits,
      timings: data.timings.map(row => ({ ...row, url: origin + run.base + row.file })),
    }),
  });
  assert.equal(submitted.status, 201);
  const { edition } = await submitted.json();
  assert.deepEqual(edition.frames.map(frame => frame.id),
    ['survey-frame', 'transect-frame']);
  const receipts = await fetch(origin + '/runs/' + run.session + '/receipts').then(r => r.json());
  for (const id of ['survey-frame', 'transect-frame', 'peg-book', 'traverse-math', 'station-evidence']) {
    assert.ok(receipts.some(row => row.id === id && row.status === 200 && row.finished),
      'receipt for ' + id);
  }
  const fetchedEdition = await fetch(
    origin + '/runs/' + run.session + '/editions/' + edition.edition).then(r => r.json());
  assert.deepEqual(fetchedEdition.frames.map(frame => frame.id), edition.frames.map(frame => frame.id));
});
