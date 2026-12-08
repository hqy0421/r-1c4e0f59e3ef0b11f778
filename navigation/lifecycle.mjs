import { pathFromAddress, routeAddress } from '../catalog/paths.mjs';
import { materializePage, ReadingCursor } from './reader.mjs';
import { FrameHost } from './frames.mjs';

export class AddressHistory {
  constructor(window, onRestore, onError) {
    this.window = window;
    this.onRestore = onRestore;
    this.onError = onError;
    this.sequence = 0;
    this.listener = () => {
      try {
        const path = this.read();
        Promise.resolve(this.onRestore(path)).catch(this.onError);
      } catch (error) {
        this.onError(error);
      }
    };
    window.addEventListener('popstate', this.listener);
  }

  read() {
    return pathFromAddress(this.window.location.href);
  }

  write(path, mode) {
    if (mode === 'restore') return;
    const url = routeAddress(this.window.location.href, path);
    const history = this.window.history;
    const state = {
      routeLoom: true,
      serial: ++this.sequence,
      path,
    };
    if (mode === 'replace' || url === this.window.location.href) {
      history.replaceState(state, '', url);
    } else {
      history.pushState(state, '', url);
    }
  }

  dispose() {
    this.window.removeEventListener('popstate', this.listener);
  }
}

export class RouteNavigator {
  constructor({
    manifest, loader, history, specimen, journal, changed,
    frameHost = null, frameCatalog = null,
  }) {
    this.manifest = manifest;
    this.loader = loader;
    this.history = history;
    this.specimen = specimen;
    this.journal = journal;
    this.changed = changed;
    this.current = null;
    this.pending = null;
    this.sequence = 0;
    this.cursor = null;
    this.frames = frameHost ?? new FrameHost({
      manifest,
      loader,
      specimen,
      catalog: frameCatalog ?? undefined,
      changed,
    });
    this.frameHost = this.frames;
  }

  async open(path, mode = 'push') {
    const tree = this.manifest.tree;
    const route = tree.get(path);
    const visit = this.journal.begin({
      path: route.path,
      from: this.current?.path ?? null,
      mode,
      entry: route.entry,
      initial: this.loader.state(route.entry),
    });
    const ticket = ++this.sequence;
    this.pending = route.path;
    this.changed();
    try {
      const module = await this.loader.load(route.entry, 'read');
      if (ticket !== this.sequence) {
        this.journal.finish(visit, 'superseded');
        return null;
      }
      // Every frame attached to a prefix on this route's lineage must be ready
      // before the address is committed and the page is presented. The ticket
      // callback keeps a slow old branch from committing its frames after a
      // newer branch has moved on.
      const presentation = await this.frames.present(route.path, {
        reason: 'read-frames',
        isCurrent: () => ticket === this.sequence,
      });
      if (ticket !== this.sequence || presentation === null) {
        this.journal.finish(visit, 'superseded');
        return null;
      }
      const page = materializePage(route, module, this.specimen, tree, presentation.frames);
      this.history.write(route.path, mode);
      this.current = page;
      this.cursor = new ReadingCursor(page);
      this.journal.finish(visit, 'opened');
      return page;
    } catch (error) {
      this.journal.finish(visit, 'failed', error.message);
      throw error;
    } finally {
      if (ticket === this.sequence) this.pending = null;
      this.changed();
    }
  }

  start() {
    return this.open(this.history.read(), 'replace');
  }

  adjacent(direction) {
    if (!this.current) throw new Error('Open a page first');
    const route = this.current.neighbors[direction];
    if (!route) return Promise.resolve(null);
    return this.open(route.path);
  }

  dispose() {
    this.frames?.dispose?.();
  }
}
