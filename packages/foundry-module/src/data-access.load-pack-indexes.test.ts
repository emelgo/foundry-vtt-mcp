import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FoundryDataAccess } from './data-access.js';

function makePack(id: string, delayMs: number, entries: Array<{ _id: string; name: string }> = []) {
  const index = new Map(entries.map(e => [e._id, e]));
  return {
    metadata: { id, type: 'Actor', label: id },
    getIndex: vi.fn(() => new Promise(resolve => setTimeout(() => resolve(index), delayMs))),
    index,
  };
}

describe('FoundryDataAccess.loadPackIndexes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('Hooks', { on: vi.fn(), callAll: vi.fn() });
    vi.stubGlobal('game', { ready: true, settings: { get: () => undefined } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns every index when all load within the budget', async () => {
    const packs = [makePack('a', 10), makePack('b', 20)];
    const p = new FoundryDataAccess().loadPackIndexes(packs, 1000);
    await vi.advanceTimersByTimeAsync(50);
    const { indexes, pending } = await p;
    expect([...indexes.keys()].sort()).toEqual(['a', 'b']);
    expect(pending).toEqual([]);
  });

  it('answers at the deadline and reports slow and not-started packs as pending', async () => {
    const packs = [makePack('fast', 10), makePack('slow', 5000), makePack('queued', 10)];
    const p = new FoundryDataAccess().loadPackIndexes(packs, 100, 2);
    await vi.advanceTimersByTimeAsync(100);
    const { indexes, pending } = await p;
    // 'fast' and then 'queued' run on one worker while 'slow' blocks the other.
    expect([...indexes.keys()].sort()).toEqual(['fast', 'queued']);
    expect(pending.map((pack: any) => pack.metadata.id)).toEqual(['slow']);
  });

  it('does not start packs that were still queued at the deadline', async () => {
    const packs = [makePack('s1', 5000), makePack('s2', 5000), makePack('never', 10)];
    const p = new FoundryDataAccess().loadPackIndexes(packs, 100, 2);
    await vi.advanceTimersByTimeAsync(100);
    const { pending } = await p;
    expect(pending.map((pack: any) => pack.metadata.id)).toEqual(['s1', 's2', 'never']);
    await vi.advanceTimersByTimeAsync(10000);
    expect(packs[2].getIndex).not.toHaveBeenCalled();
  });

  it('treats a pack whose index fails to load as pending, not as found', async () => {
    const broken = {
      metadata: { id: 'broken', type: 'Actor', label: 'broken' },
      getIndex: vi.fn(() => Promise.reject(new Error('boom'))),
      index: undefined,
    };
    const p = new FoundryDataAccess().loadPackIndexes([broken, makePack('ok', 10)], 1000);
    await vi.advanceTimersByTimeAsync(50);
    const { indexes, pending } = await p;
    expect([...indexes.keys()]).toEqual(['ok']);
    expect(pending.map((pack: any) => pack.metadata.id)).toEqual(['broken']);
  });
});
