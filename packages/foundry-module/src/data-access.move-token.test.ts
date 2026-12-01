/**
 * move-token / update-token on Foundry v14 scene Levels.
 *
 * A token whose `level` is not one of its scene's Levels is accepted on creation but cannot
 * move: TokenDocument's movement validation throws "level must exist". It happens when token
 * data built without the scene (defaulting to "defaultLevel0000") lands on a scene whose
 * levels have other ids. The bridge now repairs the level as part of the move.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FoundryDataAccess, resolveTokenLevel } from './data-access.js';

function makeScene(levelIds: string[] | null, initial?: string) {
  const levels = levelIds ? new Map(levelIds.map(id => [id, { id }])) : undefined;
  const scene: any = {
    id: 'scene-1',
    levels,
    initialLevel: levels ? (levels.get(initial ?? levelIds![0]) ?? null) : undefined,
    tokens: new Map(),
  };
  return scene;
}

function makeToken(scene: any, level: string | undefined) {
  const token: any = {
    id: 'tok-1',
    name: 'Goblin',
    _source: { level },
    update: vi.fn(async () => token),
  };
  scene.tokens.set(token.id, token);
  return token;
}

function stubGame(scene: any) {
  vi.stubGlobal('Hooks', { on: vi.fn(), callAll: vi.fn() });
  vi.stubGlobal('game', {
    ready: true,
    world: { id: 'w' },
    user: { id: 'gm', name: 'GM', isGM: true },
    settings: { get: () => true },
    scenes: { current: scene, active: scene },
  });
}

describe('resolveTokenLevel', () => {
  it('keeps a level the scene has', () => {
    expect(resolveTokenLevel(makeScene(['a', 'b'], 'a'), 'b')).toBe('b');
  });
  it("falls back to the scene's initial level for a missing or stale level", () => {
    const scene = makeScene(['ground', 'upper'], 'ground');
    expect(resolveTokenLevel(scene, 'defaultLevel0000')).toBe('ground');
    expect(resolveTokenLevel(scene, undefined)).toBe('ground');
  });
  it('leaves the field alone on scenes without Levels (v13)', () => {
    expect(resolveTokenLevel(makeScene(null), 'x')).toBeUndefined();
    expect(resolveTokenLevel(undefined, 'x')).toBeUndefined();
  });
});

describe('FoundryDataAccess.moveToken on v14 levels', () => {
  beforeEach(() => vi.spyOn(console, 'log').mockImplementation(() => undefined));
  afterEach(() => vi.unstubAllGlobals());

  it('moves a token on a valid level without touching the level', async () => {
    const scene = makeScene(['ground'], 'ground');
    const token = makeToken(scene, 'ground');
    stubGame(scene);

    const result = await new FoundryDataAccess().moveToken({ tokenId: 'tok-1', x: 100, y: 200 });

    expect(token.update).toHaveBeenCalledWith({ x: 100, y: 200 }, { animate: true });
    expect(result.levelRepaired).toBeUndefined();
  });

  it("puts a token on a stale level back on the scene's initial level as it moves", async () => {
    const scene = makeScene(['ground', 'upper'], 'ground');
    const token = makeToken(scene, 'defaultLevel0000');
    stubGame(scene);

    const result = await new FoundryDataAccess().moveToken({
      tokenId: 'tok-1',
      x: 100,
      y: 200,
      animate: false,
    });

    expect(token.update).toHaveBeenCalledWith(
      { x: 100, y: 200, level: 'ground' },
      { animate: false }
    );
    expect(result.levelRepaired).toEqual({ from: 'defaultLevel0000', to: 'ground' });
  });

  it('does not add a level on scenes without Levels (v13)', async () => {
    const scene = makeScene(null);
    const token = makeToken(scene, undefined);
    stubGame(scene);

    await new FoundryDataAccess().moveToken({ tokenId: 'tok-1', x: 1, y: 2 });

    expect(token.update).toHaveBeenCalledWith({ x: 1, y: 2 }, { animate: true });
  });

  it('update-token repairs a stale level when it changes the position', async () => {
    const scene = makeScene(['ground'], 'ground');
    const token = makeToken(scene, 'gone');
    stubGame(scene);

    await new FoundryDataAccess().updateToken({
      tokenId: 'tok-1',
      updates: { x: 5, rotation: 90 },
    });

    expect(token.update).toHaveBeenCalledWith({ x: 5, rotation: 90, level: 'ground' });
  });

  it('update-token leaves the level alone when the position does not change', async () => {
    const scene = makeScene(['ground'], 'ground');
    const token = makeToken(scene, 'gone');
    stubGame(scene);

    await new FoundryDataAccess().updateToken({ tokenId: 'tok-1', updates: { rotation: 90 } });

    expect(token.update).toHaveBeenCalledWith({ rotation: 90 });
  });
});
