function volumeLedger(specimen) {
  const groups = new Map();
  for (const slip of specimen.slips) {
    if (!groups.has(slip.volume)) groups.set(slip.volume, []);
    groups.get(slip.volume).push(slip);
  }
  return [...groups.entries()].map(([volume, slips]) => {
    const leaves = new Set(slips.map(slip => slip.leaf));
    const pegs = new Set(slips.map(slip => slip.station));
    const witnesses = new Set(slips.map(slip => slip.witness));
    return [volume, slips.length, leaves.size, pegs.size, witnesses.size];
  });
}

export function readFrame(specimen, context = {}) {
  const rows = volumeLedger(specimen);
  const volumes = new Set(specimen.slips.map(slip => slip.volume)).size;
  return {
    title: 'Sources volume frame',
    summary: 'Companion reading frame bound to the /sources catalogue prefix. It indexes the three physical field volumes behind the Sources register and stays mounted across citation, folio and witness sheets.',
    metrics: [
      { label: 'Physical volumes', value: volumes },
      { label: 'Manuscript slips', value: specimen.slips.length },
      { label: 'Witnesses', value: new Set(specimen.slips.map(slip => slip.witness)).size },
    ],
    sections: [
      {
        title: 'Frame scope',
        text: 'Applicable to /sources and every descendant route. Moving between source sheets reuses this frame; crossing from the Survey branch into Sources mounts it after the Survey frame has exited.',
      },
      ...(context.path ? [{
        title: 'Joint presentation',
        text: 'The frame is jointly presenting ' + context.path + ' with the sources page reader.',
      }] : []),
    ],
    tables: [{
      caption: 'Physical volume ledger',
      columns: ['Volume', 'Slips', 'Cited leaves', 'Pegs referenced', 'Witnesses'],
      rows,
    }],
  };
}

export function readPage(specimen) {
  return readFrame(specimen, {});
}
