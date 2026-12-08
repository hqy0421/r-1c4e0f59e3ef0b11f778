function legLedger(specimen) {
  const groups = new Map();
  for (const station of specimen.stations) {
    if (!groups.has(station.line)) groups.set(station.line, []);
    groups.get(station.line).push(station);
  }
  const rows = [];
  for (const [line, stations] of groups) {
    const ordered = [...stations].sort((a, b) => a.order - b.order);
    let chainage = 0;
    let longestName = '—';
    let longestDistance = 0;
    for (let i = 1; i < ordered.length; i += 1) {
      const previous = ordered[i - 1];
      const current = ordered[i];
      const distance = Math.hypot(current.east - previous.east, current.north - previous.north);
      chainage += distance;
      if (distance > longestDistance) {
        longestDistance = distance;
        longestName = previous.id + ' → ' + current.id;
      }
    }
    rows.push([line, Math.max(0, ordered.length - 1), chainage.toFixed(1), longestName, longestDistance.toFixed(1)]);
  }
  return rows;
}

export function readFrame(specimen, context = {}) {
  const rows = legLedger(specimen);
  return {
    title: 'Transect sheet frame',
    summary: 'Nested reading frame attached to the /survey/transects prefix. It carries the transect leg ledger and is ready together with the Survey volume frame on the Peg plan deep link.',
    metrics: [
      { label: 'Transect branches', value: rows.length },
      { label: 'Observed legs', value: rows.reduce((sum, row) => sum + Number(row[1]), 0) },
      { label: 'Deep-link sheet', value: context.path ?? '/survey/transects' },
    ],
    sections: [{
      title: 'Nested frame readiness',
      text: 'Frames at every applicable prefix level are loaded before the page is opened. This frame stays mounted while moving among transect sheets and exits when the route leaves /survey/transects.',
    }],
    tables: [{
      caption: 'Transect leg ledger',
      columns: ['Traverse', 'Legs', 'Chainage (m)', 'Longest leg', 'Longest (m)'],
      rows,
    }],
  };
}

export function readPage(specimen) {
  return readFrame(specimen, {});
}
