function traverseLoad(specimen) {
  const groups = new Map();
  for (const station of specimen.stations) {
    if (!groups.has(station.line)) groups.set(station.line, []);
    groups.get(station.line).push(station);
  }
  const rows = [];
  let chainageTotal = 0;
  for (const [line, stations] of groups) {
    const ordered = [...stations].sort((a, b) => a.order - b.order);
    let chainage = 0;
    for (let i = 1; i < ordered.length; i += 1) {
      const previous = ordered[i - 1];
      const current = ordered[i];
      chainage += Math.hypot(current.east - previous.east, current.north - previous.north);
    }
    chainageTotal += chainage;
    rows.push([line, ordered.length, Math.max(0, ordered.length - 1), chainage.toFixed(1)]);
  }
  return { lines: groups.size, rows, chainageTotal: chainageTotal.toFixed(1) };
}

export function readFrame(specimen, context = {}) {
  const load = traverseLoad(specimen);
  return {
    title: 'Survey volume frame',
    summary: 'Companion reading frame bound to the /survey catalogue prefix. It declares the independent survey-frame module and presents the Survey fascicle alongside every survey sheet.',
    metrics: [
      { label: 'Survey traverses', value: load.lines },
      { label: 'Survey stations', value: specimen.stations.length },
      { label: 'Frame chainage', value: load.chainageTotal + ' m' },
    ],
    sections: [
      {
        title: 'Frame scope',
        text: 'Applicable to /survey and every descendant route. Turning between survey sheets reuses the same mounted frame; crossing into the Sources register exits this frame.',
      },
      ...(context.path ? [{
        title: 'Joint presentation',
        text: 'The frame is mounted for ' + context.path + ' and contributes this fascicle ledger together with the page reader.',
      }] : []),
    ],
    tables: [{
      caption: 'Survey fascicle load by traverse',
      columns: ['Traverse', 'Stations', 'Legs', 'Chainage (m)'],
      rows: load.rows,
    }],
  };
}

export function readPage(specimen) {
  return readFrame(specimen, {});
}
