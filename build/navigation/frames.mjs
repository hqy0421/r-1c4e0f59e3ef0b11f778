import { normalizeTable } from './reader.mjs';
import { createFrameCatalog } from '../catalog/frames.mjs';

function frameClock() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function finishFrameView(frame, content, context) {
  if (!content || typeof content !== 'object') {
    throw new Error('Frame reader returned no content for ' + frame.id);
  }
  return Object.freeze({
    id: frame.id,
    prefix: frame.prefix,
    entry: frame.entry,
    title: String(content.title ?? frame.title).trim() || frame.title,
    path: context.path ?? frame.prefix,
    summary: String(content.summary ?? ''),
    metrics: Array.isArray(content.metrics)
      ? content.metrics.map(item => ({ label: String(item.label), value: String(item.value) }))
      : [],
    sections: Array.isArray(content.sections)
      ? content.sections.map(section => ({
        title: String(section.title),
        text: String(section.text),
      }))
      : [],
    tables: Array.isArray(content.tables) ? content.tables.map(normalizeTable) : [],
  });
}

/**
 * Runs a frame module's reader into the same normalized presentation shape
 * used by archive pages. Frame modules normally export readFrame(specimen,
 * context); modules that only implement the page contract are accepted too.
 */
export function materializeFrameView(frame, module, specimen, context = {}) {
  const callContext = {
    path: context.path ?? frame.prefix,
    prefix: frame.prefix,
    frame,
    ...context,
  };
  if (module && typeof module.readFrame === 'function') {
    return finishFrameView(frame, module.readFrame(specimen, callContext), callContext);
  }
  if (module && typeof module.readPage === 'function') {
    return finishFrameView(frame, module.readPage(specimen), callContext);
  }
  throw new Error('Frame module ' + frame.entry + ' declares no readable frame');
}

/**
 * A live, mounted frame instance. The module stays cached by the loader and
 * the pane object is reused across page turns while its prefix still applies;
 * `dispose` marks the pane as exited when the route leaves the prefix.
 */
export class FramePane {
  constructor(frame, module, view) {
    this.id = frame.id;
    this.frame = frame;
    this.prefix = frame.prefix;
    this.entry = frame.entry;
    this.module = module;
    this.view = view;
    this.state = Object.create(null);
    this.mountedAt = frameClock();
    this.disposed = false;
    this.exitCode = null;
  }

  update(view) {
    this.view = view;
  }

  dispose(code = 'prefix-exit') {
    if (this.disposed) return false;
    this.disposed = true;
    this.exitCode = code;
    return true;
  }
}

/**
 * Owns the set of mounted reading frames for the current navigation branch.
 *
 * Guarantees:
 * - present(path) loads every frame applicable to path (all prefix levels) and
 *   only commits them once the whole set is ready;
 * - frames still applicable on the next page keep their FramePane (reuse);
 * - frames no longer applicable are exited and recorded;
 * - a slow presentation from an older branch that resolves after a newer
 *   presentation is dropped and can never disturb the active branch.
 */
export class FrameHost {
  constructor(options = {}) {
    this.manifest = options.manifest ?? null;
    this.loader = options.loader ?? null;
    this.specimen = options.specimen ?? null;
    this.catalog = options.catalog
      ?? this.manifest?.frameCatalog
      ?? createFrameCatalog(options.frames ?? options.document ?? []);
    this.changed = options.changed ?? (() => {});
    this.active = new Map();
    this.exits = [];
    this.generation = 0;
    this.presentations = 0;
  }

  plan(path) {
    return this.catalog.forPath(path);
  }

  state(id) {
    return this.active.has(id) ? 'mounted' : 'exited';
  }

  async present(path, options = {}) {
    const generation = ++this.generation;
    const presentation = ++this.presentations;
    const declarations = this.plan(path);
    const loaded = await Promise.all(declarations.map(async frame => {
      if (!this.loader) throw new Error('FrameHost requires an archive loader');
      const module = await this.loader.load(
        frame.entry,
        options.reason ?? ('frame:' + frame.id),
        { reader: 'readFrame' },
      );
      const view = materializeFrameView(frame, module, this.specimen, {
        path,
        ...(options.context ?? {}),
      });
      return { frame, module, view };
    }));
    // A newer branch has started (or the navigator ticket moved on): the old
    // branch's late-ready frames must not install themselves.
    if (generation !== this.generation) return null;
    if (typeof options.isCurrent === 'function' && options.isCurrent() === false) {
      return null;
    }
    const panes = this.commit(loaded, { reason: options.reason ?? 'navigation', presentation });
    return {
      presentation,
      generation,
      path,
      frames: panes.map(pane => pane.view),
      panes,
    };
  }

  commit(loaded, meta = {}) {
    const wanted = new Set(loaded.map(row => row.frame.id));
    for (const [id, pane] of [...this.active]) {
      if (!wanted.has(id)) this.exit(pane, 'prefix-exit', meta.reason ?? 'navigation');
    }
    return loaded.map(({ frame, module, view }) => {
      const current = this.active.get(frame.id);
      if (current && !current.disposed) {
        current.update(view);
        current.frame = frame;
        current.module = module;
        return current;
      }
      const pane = new FramePane(frame, module, view);
      this.active.set(pane.id, pane);
      return pane;
    });
  }

  exit(pane, code = 'prefix-exit', reason = '') {
    if (this.active.get(pane.id) === pane) this.active.delete(pane.id);
    const disposed = pane.dispose(code);
    this.exits.push({
      id: pane.id,
      prefix: pane.prefix,
      entry: pane.entry,
      code,
      reason: String(reason),
      disposed,
      at: frameClock(),
    });
    return pane;
  }

  snapshot() {
    return {
      generation: this.generation,
      presentations: this.presentations,
      active: [...this.active.keys()],
      mounted: [...this.active.values()].map(pane => ({
        id: pane.id,
        prefix: pane.prefix,
        entry: pane.entry,
        disposed: pane.disposed,
        exitCode: pane.exitCode,
      })),
      exits: this.exits.map(row => ({ ...row })),
    };
  }

  dispose() {
    for (const pane of [...this.active.values()]) {
      this.exit(pane, 'host-dispose', 'reading desk disposed');
    }
  }
}

export const FrameLifecycle = FrameHost;
export const ReadingFrameHost = FrameHost;
export const VolumeFrameHost = FrameHost;
export const FascicleFrameHost = FrameHost;
export const FrameManager = FrameHost;
export const FrameDeck = FrameHost;
export const ReadingFrames = FrameHost;
