import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FoundryDataAccess } from './data-access.js';

describe('FoundryDataAccess.managePlaylists create', () => {
  let createDocuments: ReturnType<typeof vi.fn>;
  let createEmbeddedDocuments: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    createEmbeddedDocuments = vi.fn(async () => []);
    const doc = { id: 'pl-1', name: 'Combate', mode: 0, createEmbeddedDocuments };
    createDocuments = vi.fn(async () => [doc]);
    vi.stubGlobal('Hooks', { on: vi.fn(), callAll: vi.fn() });
    // Like v14: the world collection has no createDocuments; only the Document class does.
    vi.stubGlobal('game', {
      ready: true,
      world: { id: 'w' },
      user: { id: 'gm', isGM: true },
      playlists: { contents: [] },
      settings: { get: (_m: string, key: string) => key === 'allowWriteOperations' },
    });
    vi.stubGlobal('Playlist', { createDocuments });
    vi.stubGlobal('CONFIG', {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it('creates the playlist through the Playlist document class, then its sounds', async () => {
    const result = await new FoundryDataAccess().managePlaylists({
      action: 'create',
      name: 'Combate',
      mode: 1,
      sounds: [{ path: 'music/batalla.ogg', name: 'Batalla' }],
    });

    expect(createDocuments).toHaveBeenCalledWith([{ name: 'Combate', mode: 1 }]);
    expect(createEmbeddedDocuments).toHaveBeenCalledWith('PlaylistSound', [
      { path: 'music/batalla.ogg', name: 'Batalla' },
    ]);
    expect(result).toMatchObject({ success: true, playlist: { id: 'pl-1' }, soundsCreated: 1 });
  });
});
