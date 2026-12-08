function folioLedger(specimen) {
  const groups = new Map();
  for (const slip of specimen.slips) {
    if (!groups.has(slip.volume)) groups.set(slip.volume, []);
    groups.get(slip.volume).push(slip);
  }
  return [...groups.entries()].map(([volume, slips]) => {
    const leaves = new Map();
    for (const slip of slips) {
      if (!leaves.has(slip.leaf)) leaves.set(slip.leaf, new Set());
      leaves.get(slip.leaf).add(slip.side);
    }
    let bothSides = 0;
    for (const sides of leaves.values()) {
      if (sides.has('r') && sides.has('v')) bothSides += 1;
    }
    const pegs = new Set(slips.map(slip => slip.station)).size;
    return [volume, slips.length, leaves.size, bothSides, pegs];
  });
}

export function readFrame(specimen, context = {}) {
  const rows = folioLedger(specimen);
  return {
    title: 'Folio concordance frame',
    summary: 'Nested reading frame attached to the /sources/folios prefix. It summarises leaf sides and mixed recto/verso coverage for the folio concordance and station folio locator.',
    metrics: [
      { label: 'Volume ledgers', value: rows.length },
      { label: 'Indexed leaf runs', value: rows.reduce((sum, row) => sum + Number(row[2]), 0) },
      { label: 'Current sheet', value: context.path ?? '/sources/folios' },
    ],
    sections: [{
      title: 'Nested frame readiness',
      text: 'This frame loads alongside the Sources volume frame for every /sources/folios page. It is reused while turning between Folio concordance and Station folio locator, and exits when the route leaves that prefix.',
    }],
    tables: [{
      caption: 'Folio side coverage',
      columns: ['Volume', 'Slips', 'Indexed leaves', 'Leaves with both sides', 'Distinct pegs'],
      rows,
    }],
  };
}

export function readPage(specimen) {
  return readFrame(specimen, {});
}
