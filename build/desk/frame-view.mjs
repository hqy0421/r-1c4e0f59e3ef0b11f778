import { element, heading, metrics, table } from './elements.mjs';

// Renderers for the volume/fascicle reading frames. A frame descriptor is the
// normalized view produced by materializeFrameView (id/prefix/entry/title/
// summary/metrics/sections/tables); declaration-only rows are tolerated too.

export function framePanel(frame, options = {}) {
  if (!frame) return null;
  const id = frame.id ?? frame.frameId ?? frame.key ?? 'frame';
  const prefix = frame.prefix ?? frame.framePrefix ?? frame.scope ?? '/';
  const entry = frame.entry ?? frame.module ?? frame.source ?? frame.chunk ?? '';
  const ready = options.ready ?? frame.ready ?? true;
  const title = frame.title ?? frame.label ?? id;
  return element('section', {
    className: 'reading-frame' + (options.className ? ' ' + options.className : ''),
    'data-frame': id,
    'data-frame-id': id,
    'data-frame-prefix': prefix,
    'data-frame-entry': entry,
    'data-frame-ready': ready === false ? 'false' : 'true',
  },
    element('header', { className: 'frame-head' },
      heading(title, 2),
      element('span', { className: 'frame-tag', text: prefix }),
    ),
    frame.description && !frame.summary
      ? element('p', { className: 'frame-summary', text: frame.description })
      : null,
    frame.summary ? element('p', { className: 'frame-summary', text: frame.summary }) : null,
    Array.isArray(frame.metrics) && frame.metrics.length ? metrics(frame.metrics) : null,
    ...(Array.isArray(frame.sections) ? frame.sections : []).map(section =>
      element('section', { className: 'frame-section' },
        heading(section.title, 3),
        section.text ? element('p', { text: section.text }) : null,
      )),
    ...(Array.isArray(frame.tables) ? frame.tables : []).map(data =>
      table(data.columns ?? [], data.rows ?? [], data.caption ?? ''),
    ),
  );
}

export function framesView(frames, options = {}) {
  const list = Array.isArray(frames) ? frames.filter(Boolean) : [];
  if (!list.length && !options.always) return null;
  return element('section', {
    className: 'reading-frames',
    'data-frames': String(list.length),
    'aria-label': options.ariaLabel ?? 'Volume reading frames',
  },
    heading(options.heading ?? 'Volume frames', 2),
    element('div', { className: 'frames-stack' },
      ...list.map(frame => framePanel(frame, options)),
    ),
  );
}

export const framesSection = framesView;

export function frameLifecyclePanel(host) {
  if (!host) return null;
  const snapshot = typeof host.snapshot === 'function' ? host.snapshot() : null;
  const active = snapshot?.active ?? [...(host.active?.keys?.() ?? [])];
  const exits = snapshot?.exits ?? host.exits ?? [];
  const rows = exits.map(record => element('li', { className: 'frame-exit-row' },
    element('code', { text: record.id ?? record.frameId }),
    element('span', { className: 'frame-exit-code', text: record.code ?? 'prefix-exit' }),
    element('span', { className: 'frame-exit-reason', text: record.reason ?? '' }),
  ));
  return element('section', { className: 'panel frame-lifecycle', 'data-frame-lifecycle': 'true' },
    heading('Frame lifecycle', 2),
    metrics([
      { label: 'Generation', value: snapshot?.generation ?? host.generation ?? 0 },
      { label: 'Presentations', value: snapshot?.presentations ?? host.presentations ?? 0 },
      { label: 'Active frames', value: active.length },
      { label: 'Exited frames', value: exits.length },
    ]),
    element('div', { className: 'frame-active-list' },
      active.length
        ? active.map(id => element('code', { className: 'frame-active-chip', text: id }))
        : [element('p', { className: 'note', text: 'No frame currently mounted.' })],
    ),
    exits.length
      ? element('ul', { className: 'frame-exit-log' }, ...rows)
      : null,
  );
}
