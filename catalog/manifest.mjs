import { RouteTree } from './tree.mjs';
import { ModuleGraph } from './graph.mjs';
import { createFrameCatalog } from './frames.mjs';

export class ArchiveManifest {
  constructor(document) {
    if (document.format !== 1 || !/^[0-9a-f]{16}$/.test(document.build)) {
      throw new Error('Unsupported catalogue build');
    }
    this.build = document.build;
    this.title = document.title;
    this.tree = new RouteTree(document.routes);
    this.graph = new ModuleGraph(document.assets);
    this.frameCatalog = createFrameCatalog(document, this.tree);
    this.frames = this.frameCatalog.frames;
    this.owners = new Map();
    for (const route of this.tree.subtree('/')) {
      for (const id of this.graph.closure(route.entry)) {
        if (!this.owners.has(id)) this.owners.set(id, []);
        this.owners.get(id).push(route.path);
      }
    }
    // Frame modules are independently declared chunks. Their consumers are the
    // catalogue routes inside the attached prefix (the prefix route itself
    // included), so allocation and delivery evidence can treat them like pages.
    this.frameOwners = new Map();
    for (const frame of this.frameCatalog.frames) {
      const consumers = this.tree.subtree(frame.prefix).map(route => route.path);
      this.frameOwners.set(frame.id, consumers);
      for (const id of this.graph.closure(frame.entry)) {
        if (!this.owners.has(id)) this.owners.set(id, []);
        const list = this.owners.get(id);
        for (const path of consumers) {
          if (!list.includes(path)) list.push(path);
        }
      }
    }
    for (const asset of this.graph.byId.values()) {
      if (!this.owners.has(asset.id)) {
        throw new Error('Unreachable archive module ' + asset.id);
      }
    }
  }

  consumers(id) {
    this.graph.asset(id);
    return [...this.owners.get(id)];
  }

  framesFor(path) {
    return this.frameCatalog.forPath(path);
  }

  allocation(paths) {
    const routes = this.tree.inReadingOrder(paths);
    const entries = routes.map(route => route.entry);
    const selectedFrames = [];
    const frameIndex = new Map();
    for (const route of routes) {
      for (const frame of this.frameCatalog.forPath(route.path)) {
        if (!frameIndex.has(frame.id)) {
          frameIndex.set(frame.id, frame);
          selectedFrames.push(frame);
        }
      }
    }
    const frameEntries = selectedFrames.map(frame => frame.entry);
    const modules = this.graph.union([...entries, ...frameEntries]);
    const rows = modules.map(id => {
      const asset = this.graph.asset(id);
      const consumers = this.consumers(id);
      const selected = routes.filter(route => consumers.includes(route.path));
      const frame = selectedFrames.find(candidate => candidate.entry === id) ?? null;
      return {
        id,
        file: asset.file,
        bytes: asset.bytes,
        pages: selected.map(route => route.path),
        shared: selected.length > 1,
        kind: frame ? 'frame' : 'page',
        frameId: frame?.id ?? null,
        framePrefix: frame?.prefix ?? null,
      };
    });
    const frameRows = rows.filter(row => row.kind === 'frame');
    // Shared-byte accounting for the release budget stays scoped to the page
    // reader closures; frame footprint is reported separately.
    const sharedBytes = rows
      .filter(row => row.shared && row.kind === 'page')
      .reduce((sum, row) => sum + row.bytes, 0);
    return {
      routes,
      frames: selectedFrames.map(frame => ({
        ...frame,
        pages: rows.find(row => row.frameId === frame.id)?.pages ?? [],
      })),
      rows,
      frameRows,
      bytes: this.graph.weight(modules),
      frameBytes: this.graph.weight(frameEntries),
      sharedBytes,
    };
  }

  assetForResource(url, base) {
    const parsed = new URL(url, base);
    const root = new URL(base);
    if (parsed.origin !== root.origin || parsed.search) return null;
    const prefix = root.pathname;
    if (!parsed.pathname.startsWith(prefix)) return null;
    const file = parsed.pathname.slice(prefix.length);
    return this.graph.byFile.get(file) ?? null;
  }

  moduleURL(id, base) {
    const file = this.graph.asset(id).file;
    return new URL(file, base).toString();
  }
}
