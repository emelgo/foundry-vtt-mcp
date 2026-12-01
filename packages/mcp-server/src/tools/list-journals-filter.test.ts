import { describe, expect, it } from 'vitest';
import { filterJournalsByFolder } from './quest-creation.js';

const journals = [
  { id: 'a', name: 'Calendar Events - Mini Calendar', folder: 'Mini Calendar' },
  { id: 'b', name: 'Bárbara', folder: 'Campaña/PNJ' },
  { id: 'c', name: 'Suelto', folder: null },
  { id: 'd', name: 'Taberna', folder: 'Campaña/Lugares' },
];

describe('filterJournalsByFolder', () => {
  it('returns everything without options', () => {
    expect(filterJournalsByFolder(journals, {})).toHaveLength(4);
  });

  it('keeps only journals inside a folder path, ignoring case', () => {
    expect(filterJournalsByFolder(journals, { folder: 'pnj' }).map(j => j.id)).toEqual(['b']);
    expect(filterJournalsByFolder(journals, { folder: 'campaña' }).map(j => j.id)).toEqual([
      'b',
      'd',
    ]);
  });

  it('leaves out excluded folders but keeps journals with no folder', () => {
    expect(
      filterJournalsByFolder(journals, { excludeFolders: ['mini calendar'] }).map(j => j.id)
    ).toEqual(['b', 'c', 'd']);
  });

  it('never matches a folder filter against a journal with no folder', () => {
    expect(filterJournalsByFolder(journals, { folder: 'Suelto' })).toEqual([]);
  });

  it('ignores blank exclusions', () => {
    expect(filterJournalsByFolder(journals, { excludeFolders: ['  '] })).toHaveLength(4);
  });
});
