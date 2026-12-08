import { containsPath, pathSegments, routePath } from './paths.mjs';

const DOCUMENT_KEYS = ['frames', 'readingFrames', 'volumeFrames', 'fascicleFrames', 'panes'];

export function frameRowsFromDocument(document) {
  if (!document || typeof document !== 'object') return [];
  for (const key of DOCUMENT_KEYS) {
    if (Array.isArray(document[key])) return document[key];
  }
  return [];
}

export function normalizeFrame(input, index = 0) {
  if (!input || typeof input !== 'object') {
    throw new Error('Invalid reading frame declaration at index ' + index);
  }
  const prefix = routePath(input.prefix ?? input.path ?? input.scope ?? '/');
  const entry = String(input.entry ?? input.module ?? input.source ?? input.chunk ?? '').trim();
  if (!/^[a-z][a-z0-9-]*$/.test(entry)) {
    throw new Error('Reading frame at ' + prefix + ' must declare an independent module');
  }
  const id = String(input.id ?? input.key ?? input.name ?? entry).trim();
  if (!/^[a-z][a-z0-9-]*$/.test(id)) {
    throw new Error('Invalid reading frame identifier at ' + prefix);
  }
  const title = String(input.title ?? input.label ?? input.name ?? id).trim() || id;
  const order = Number.isInteger(input.order) ? input.order : index;
  return Object.freeze({
    id,
    prefix,
    entry,
    title,
    order,
    description: String(input.description ?? input.note ?? ''),
  });
}

function prefixDepth(prefix) {
  return prefix === '/' ? 0 : pathSegments(prefix).length;
}

function compareFrames(a, b) {
  return prefixDepth(a.prefix) - prefixDepth(b.prefix)
    || a.order - b.order
    || a.id.localeCompare(b.id);
}

/**
 * Resolves the reading frames attached to catalogue prefixes.
 *
 * A frame applies to a route when its prefix is that route or one of its
 * ancestors. The returned order is top-down (shallowest attachment first),
 * which is also the order in which nested frames are presented.
 */
export class FrameCatalog {
  constructor(rows = [], tree = null) {
    const list = Array.isArray(rows) ? rows : frameRowsFromDocument(rows);
    this.frames = [];
    this.byId = new Map();
    this.byPrefix = new Map();
    list.forEach((row, index) => {
      const frame = normalizeFrame(row, index);
      if (this.byId.has(frame.id)) {
        throw new Error('Repeated reading frame ' + frame.id);
      }
      if (tree?.routes && !tree.routes.has(frame.prefix)) {
        throw new Error('Frame prefix is not a catalogue route: ' + frame.prefix);
      }
      this.frames.push(frame);
      this.byId.set(frame.id, frame);
      if (!this.byPrefix.has(frame.prefix)) this.byPrefix.set(frame.prefix, []);
      this.byPrefix.get(frame.prefix).push(frame);
    });
    for (const frames of this.byPrefix.values()) {
      frames.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
      Object.freeze(frames);
    }
    Object.freeze(this.frames);
  }

  get(id) {
    const frame = this.byId.get(id);
    if (!frame) throw new Error('Unknown reading frame ' + id);
    return frame;
  }

  has(id) {
    return this.byId.has(id);
  }

  forPath(path) {
    const key = routePath(path);
    return this.frames
      .filter(frame => containsPath(frame.prefix, key))
      .sort(compareFrames);
  }

  applicable(path) {
    return this.forPath(path);
  }

  framesFor(path) {
    return this.forPath(path);
  }

  resolve(path) {
    return this.forPath(path);
  }

  forPrefix(prefix) {
    return [...(this.byPrefix.get(routePath(prefix)) ?? [])];
  }

  size() {
    return this.frames.length;
  }
}

export function createFrameCatalog(documentOrRows = [], tree = null) {
  if (documentOrRows instanceof FrameCatalog) return documentOrRows;
  return new FrameCatalog(documentOrRows, tree);
}

// Compatibility aliases for the vocabulary used around the feature.
export const FrameRegistry = FrameCatalog;
export const FrameIndex = FrameCatalog;
export const VolumeFrameCatalog = FrameCatalog;
export const ReadingFrameCatalog = FrameCatalog;
export const FascicleCatalog = FrameCatalog;
