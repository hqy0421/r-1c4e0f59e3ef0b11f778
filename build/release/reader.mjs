import { containsPath, pathSegments, routePath } from '../catalog/paths.mjs';

export class IssuedDirectory {
  constructor(edition) {
    this.edition = edition;
    this.routes = new Map();
    this.modules = new Map();
    for (const asset of edition.assets) {
      if (this.modules.has(asset.id)) throw new Error('Repeated edition module');
      this.modules.set(asset.id, asset);
    }
    for (const page of edition.navigation) {
      if (this.routes.has(page.path)) throw new Error('Repeated edition path');
      this.routes.set(page.path, page);
    }
    for (const page of this.routes.values()) this.validatePage(page);
    this.frames = new Map();
    for (const frame of edition.frames ?? []) {
      this.validateFrame(frame);
      if (this.frames.has(frame.id)) throw new Error('Repeated edition frame');
      this.frames.set(frame.id, frame);
    }
  }

  validatePage(page) {
    if (page.parent !== null && !this.routes.has(page.parent)) {
      throw new Error('Unpublished parent of ' + page.path);
    }
    if (!page.imports.includes(page.entry)) {
      throw new Error('Missing edition entry for ' + page.path);
    }
    const listed = new Set(page.imports);
    const reachable = new Set();
    const pending = [page.entry];
    while (pending.length) {
      const id = pending.pop();
      if (reachable.has(id)) continue;
      reachable.add(id);
      const module = this.modules.get(id);
      if (!module || !listed.has(id) || !module.consumers.includes(page.path)) {
        throw new Error('Incomplete edition module ' + id + ' for ' + page.path);
      }
      pending.push(...module.imports);
    }
    if (reachable.size !== listed.size) {
      throw new Error('Unreachable dependency in ' + page.path);
    }
  }

  validateFrame(frame) {
    const prefix = routePath(frame.prefix);
    const entry = this.modules.get(frame.entry);
    if (!entry) throw new Error('Edition frame ' + frame.id + ' is missing its module');
    const listed = new Set(frame.imports ?? [frame.entry]);
    if (!listed.has(frame.entry)) {
      throw new Error('Edition frame ' + frame.id + ' does not list its entry');
    }
    const reachable = new Set();
    const pending = [frame.entry];
    while (pending.length) {
      const id = pending.pop();
      if (reachable.has(id)) continue;
      reachable.add(id);
      const module = this.modules.get(id);
      if (!module || !listed.has(id)) {
        throw new Error('Incomplete edition frame module ' + id + ' for ' + frame.id);
      }
      pending.push(...module.imports);
    }
    if (reachable.size !== listed.size) {
      throw new Error('Unreachable frame dependency in ' + frame.id);
    }
    return prefix;
  }

  framesForPath(path) {
    const key = routePath(path);
    return [...this.frames.values()]
      .filter(frame => containsPath(frame.prefix, key))
      .sort((a, b) =>
        pathSegments(a.prefix).length - pathSegments(b.prefix).length
        || a.id.localeCompare(b.id));
  }

  roots() {
    return this.edition.navigation.filter(page => page.parent === null);
  }

  children(path) {
    return this.edition.navigation.filter(page => page.parent === path);
  }

  page(path) {
    const page = this.routes.get(path);
    if (!page) throw new Error('Page is outside this edition');
    this.validatePage(page);
    return page;
  }

  sequence() {
    const rows = [];
    const seen = new Set();
    const append = (page, depth) => {
      if (seen.has(page.path)) throw new Error('Repeated edition navigation edge');
      seen.add(page.path);
      rows.push({ ...page, depth });
      for (const child of this.children(page.path)) append(child, depth + 1);
    };
    for (const page of this.roots()) append(page, 0);
    if (rows.length !== this.routes.size) throw new Error('Disconnected edition');
    return rows;
  }
}
