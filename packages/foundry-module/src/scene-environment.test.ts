import { afterEach, describe, expect, it, vi } from 'vitest';
import { SceneEnvironment, describeTime } from './scene-environment.js';

function setup(options: { allowWrite?: boolean; tables?: any[]; messageModes?: boolean } = {}) {
  const lights = [
    {
      id: 'l1',
      x: 100.4,
      y: 200,
      hidden: false,
      config: { bright: 10, dim: 20 },
      flags: { tagger: { tags: ['taberna'] } },
    },
    { id: 'l2', x: 300, y: 400, hidden: true, config: { bright: 5, dim: 10 }, flags: {} },
  ];
  const walls = [
    { id: 'w1', door: 1, ds: 0, c: [0, 0, 100, 0], flags: {} },
    { id: 'w2', door: 2, ds: 2, c: [0, 0, 0, 50], flags: { tagger: { tags: 'sotano' } } },
    { id: 'w3', door: 0, ds: 0, c: [0, 0, 1, 1], flags: {} },
  ];
  const scene: any = {
    id: 's1',
    name: 'Posada',
    environment: { darknessLevel: 0.25, globalLight: { enabled: true } },
    lights: { contents: lights },
    walls: { contents: walls },
    update: vi.fn(async (u: any) => {
      if ('environment.darknessLevel' in u)
        scene.environment.darknessLevel = u['environment.darknessLevel'];
      if ('environment.globalLight.enabled' in u)
        scene.environment.globalLight.enabled = u['environment.globalLight.enabled'];
    }),
    updateEmbeddedDocuments: vi.fn(async () => []),
  };
  const time = {
    worldTime: 3600,
    advance: vi.fn(async (s: number) => {
      time.worldTime += s;
    }),
    calendar: {
      format: (t: number) => `día ${Math.floor(t / 86400) + 1}, ${Math.floor((t % 86400) / 3600)}h`,
    },
  };
  const tables = Object.assign(options.tables ?? [], {
    get: (id: string) => (options.tables ?? []).find(t => t.id === id),
  });
  vi.stubGlobal('Hooks', { on: vi.fn(), callAll: vi.fn() });
  vi.stubGlobal('game', {
    ready: true,
    user: { id: 'gm', isGM: true },
    settings: {
      get: (_m: string, k: string) =>
        k === 'allowWriteOperations' ? (options.allowWrite ?? true) : undefined,
    },
    scenes: { current: scene, active: scene },
    time,
    tables,
  });
  vi.stubGlobal(
    'CONFIG',
    options.messageModes === false ? {} : { ChatMessage: { modes: { public: {}, gm: {} } } }
  );
  return { scene, time };
}

describe('SceneEnvironment', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('describes darkness, lights, doors (not plain walls), tags and the time', () => {
    setup();
    const env: any = new SceneEnvironment().getSceneEnvironment();
    expect(env).toMatchObject({
      darkness: 0.25,
      globalLight: true,
      lightCount: 2,
      doorCount: 2,
      time: { worldTime: 3600, date: 'día 1, 1h' },
    });
    expect(env.lights[0]).toEqual({
      id: 'l1',
      x: 100,
      y: 200,
      on: true,
      bright: 10,
      dim: 20,
      tags: ['taberna'],
    });
    expect(env.lights[1].on).toBe(false);
    expect(env.doors).toEqual([
      { id: 'w1', state: 'closed', secret: false, x: 50, y: 0 },
      { id: 'w2', state: 'locked', secret: true, x: 0, y: 25, tags: ['sotano'] },
    ]);
  });

  it('sets darkness and switches only the lights that need it', async () => {
    const { scene } = setup();
    const r = await new SceneEnvironment().setSceneLighting({
      darkness: 0.9,
      lights: 'all',
      on: true,
    });
    expect(scene.update).toHaveBeenCalledWith({ 'environment.darknessLevel': 0.9 });
    expect(scene.updateEmbeddedDocuments).toHaveBeenCalledWith('AmbientLight', [
      { _id: 'l2', hidden: false },
    ]);
    expect(r).toEqual({ darkness: 0.9, globalLight: true, lightsChanged: 1 });
  });

  it('switches lights by Tagger tag and refuses an unknown tag or a missing on', async () => {
    const { scene } = setup();
    const env = new SceneEnvironment();
    await env.setSceneLighting({ tag: 'taberna', on: false });
    expect(scene.updateEmbeddedDocuments).toHaveBeenCalledWith('AmbientLight', [
      { _id: 'l1', hidden: true },
    ]);
    await expect(env.setSceneLighting({ tag: 'nada', on: true })).rejects.toThrow(/tag/);
    await expect(env.setSceneLighting({ lights: ['l1'] })).rejects.toThrow(/on/);
    await expect(env.setSceneLighting({ darkness: 2 })).rejects.toThrow(/between 0 and 1/);
  });

  it('opens doors by id or all, touching only the ones that change', async () => {
    const { scene } = setup();
    const env = new SceneEnvironment();
    const r = await env.manageDoors({ doors: 'all', state: 'open' });
    expect(scene.updateEmbeddedDocuments).toHaveBeenCalledWith('Wall', [
      { _id: 'w1', ds: 1 },
      { _id: 'w2', ds: 1 },
    ]);
    expect(r).toMatchObject({ changed: 2 });
    await expect(env.manageDoors({ doors: ['w3'], state: 'open' })).rejects.toThrow(
      /Door not found/
    );
  });

  it('advances the world clock and reports before and after', async () => {
    const { time } = setup();
    const r: any = await new SceneEnvironment().advanceTime({ hours: 8, minutes: 30 });
    expect(time.advance).toHaveBeenCalledWith(30600);
    expect(r.before.worldTime).toBe(3600);
    expect(r.after.worldTime).toBe(34200);
    await expect(new SceneEnvironment().advanceTime({})).rejects.toThrow(/positive/);
  });

  it('draws a roll table by name with a message mode (v14) or roll mode (v13)', async () => {
    const draw = vi.fn(async () => ({
      roll: { formula: '1d6', total: 4 },
      results: [{ name: 'Un lobo hambriento' }],
    }));
    setup({ tables: [{ id: 't1', name: 'Encuentros', draw }] });
    const r = await new SceneEnvironment().drawRollTable({ table: 'encuentros', visibility: 'gm' });
    expect(draw).toHaveBeenCalledWith({ messageMode: 'gm' });
    expect(r).toEqual({
      table: 'Encuentros',
      roll: { formula: '1d6', total: 4 },
      results: [{ text: 'Un lobo hambriento' }],
      visibility: 'gm',
    });
    vi.unstubAllGlobals();
    setup({ tables: [{ id: 't1', name: 'Encuentros', draw }], messageModes: false });
    await new SceneEnvironment().drawRollTable({ table: 't1' });
    expect(draw).toHaveBeenLastCalledWith({ rollMode: 'publicroll' });
  });

  it('refuses writes when they are disabled', async () => {
    setup({ allowWrite: false });
    await expect(
      new SceneEnvironment().manageDoors({ doors: 'all', state: 'open' })
    ).rejects.toThrow(/disabled/);
  });

  it('describeTime works without a calendar', () => {
    vi.stubGlobal('game', { time: { worldTime: 10 } });
    expect(describeTime()).toEqual({ worldTime: 10 });
  });
});
