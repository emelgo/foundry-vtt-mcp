import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageTools, validateDataImagePath } from './images.js';

function collection<T extends { id: string }>(
  items: T[]
): T[] & { get(id: string): T | undefined } {
  return Object.assign(items, {
    get(id: string) {
      return items.find(i => i.id === id);
    },
  });
}

function stubFoundry(
  options: { allowWrite?: boolean; generation?: number; exists?: boolean } = {}
): Record<string, any> {
  const { allowWrite = true, generation = 14, exists = true } = options;
  const created: any[] = [];
  const actorUpdate = vi.fn(async function (this: any, data: any) {
    if (data.img) this.img = data.img;
    if (data['prototypeToken.texture.src'])
      this.prototypeToken.texture.src = data['prototypeToken.texture.src'];
  });
  const ana: any = {
    id: 'a1',
    name: 'Ana',
    img: 'icons/svg/mystery-man.svg',
    prototypeToken: { texture: { src: 'icons/svg/mystery-man.svg' } },
    items: collection([{ id: 'i2', name: 'Daga', img: 'x', update: vi.fn() }]),
  };
  ana.update = actorUpdate.bind(ana);
  const sceneUpdateTokens = vi.fn(async () => []);
  const scene: any = {
    id: 's1',
    name: 'Taberna',
    tokens: [
      { id: 't1', actorId: 'a1' },
      { id: 't2', actorId: 'otro' },
    ],
    updateEmbeddedDocuments: sceneUpdateTokens,
  };
  const pageCreate = vi.fn(async (_type: string, data: any[]) =>
    data.map((d, i) => ({ id: `p${i}`, ...d }))
  );
  const journal: any = {
    id: 'j1',
    name: 'Misión del puente',
    pages: [{ id: 'p0', sort: 200000 }],
    createEmbeddedDocuments: pageCreate,
  };
  const sword: any = { id: 'i1', name: 'Espada', img: 'x', update: vi.fn() };
  const folders: any[] = [];

  vi.stubGlobal('CONST', {
    GRID_TYPES: { SQUARE: 1 },
    DOCUMENT_OWNERSHIP_LEVELS: { OBSERVER: 2 },
    FOG_EXPLORATION_MODES: { INDIVIDUAL: 1 },
  });
  const SceneClass: any = function (this: any, data: any) {
    Object.assign(this, data, { levels: [] });
  };
  Object.assign(SceneClass, {
    metadata: { defaultLevelId: 'defaultLevel0000' },
    create: vi.fn(async (data: any) => {
      created.push(data);
      const level = data.levels?.[0];
      return {
        id: 'new',
        ...data,
        folder: folders.find(f => f.id === data.folder) ?? null,
        initialLevel: level
          ? { id: level._id, name: level.name, background: level.background }
          : undefined,
        activate: vi.fn(),
      };
    }),
  });
  vi.stubGlobal('foundry', {
    utils: { getRoute: (p: string) => `/${p}` },
    documents: {
      Scene: SceneClass,
      Level:
        generation >= 14
          ? { defaultName: ({ parent }: any) => (parent?.levels ? 'Nivel' : 'sin padre') }
          : undefined,
      Folder: {
        create: vi.fn(async (data: any) => {
          const f = { id: `f${folders.length}`, ...data };
          folders.push(f);
          return f;
        }),
      },
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: exists }))
  );
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1536;
      naturalHeight = 1024;
      onload: () => void = () => undefined;
      onerror: () => void = () => undefined;
      set src(_v: string) {
        setTimeout(() => (exists ? this.onload() : this.onerror()), 0);
      }
    }
  );
  vi.stubGlobal('game', {
    ready: true,
    user: { id: 'gm', isGM: true },
    world: { id: 'mundo' },
    release: { generation },
    settings: {
      get: (_m: string, k: string) => (k === 'allowWriteOperations' ? allowWrite : undefined),
    },
    actors: collection([ana]),
    items: collection([sword]),
    journal: collection([journal]),
    scenes: collection([scene]),
    folders,
  });
  return {
    created,
    ana,
    scene,
    sceneUpdateTokens,
    journal,
    pageCreate,
    sword,
    SceneClass,
    folders,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('validateDataImagePath', () => {
  it('only accepts images of this world or assets/', () => {
    expect(validateDataImagePath(' worlds/mundo/a.png ', 'mundo')).toBe('worlds/mundo/a.png');
    expect(validateDataImagePath('assets/a.webp', 'mundo')).toBe('assets/a.webp');
    expect(() => validateDataImagePath('worlds/otro/a.png', 'mundo')).toThrow(/worlds\/mundo/);
    expect(() => validateDataImagePath('worlds/mundo/../otro/a.png', 'mundo')).toThrow(/\.\./);
    expect(() => validateDataImagePath('worlds/mundo/%2e%2e/x/a.png', 'mundo')).toThrow(/\.\./);
    expect(() => validateDataImagePath('https://x.test/a.png', 'mundo')).toThrow(/External/);
    expect(() => validateDataImagePath('/etc/a.png', 'mundo')).toThrow(/relative/);
    expect(() => validateDataImagePath('modules/m/a.png', 'mundo')).toThrow(/inside/);
    expect(() => validateDataImagePath('worlds/mundo/a.js', 'mundo')).toThrow(/Not an image/);
    expect(() => validateDataImagePath('', 'mundo')).toThrow(/required/);
  });
});

describe('createSceneFromImage', () => {
  let env: Record<string, any>;
  beforeEach(() => {
    env = stubFoundry();
  });

  it('creates the scene with a v14 level and the defaults, without a folder', async () => {
    const result = await new ImageTools().createSceneFromImage({
      name: 'Cripta',
      image: 'worlds/mundo/mapas/cripta.png',
    });
    const data = env.created[0];
    expect(data.levels).toEqual([
      {
        _id: 'defaultLevel0000',
        name: 'Nivel',
        background: { src: 'worlds/mundo/mapas/cripta.png', color: '#999999' },
      },
    ]);
    expect(data.initialLevel).toBe('defaultLevel0000');
    expect(data.background).toBeUndefined();
    expect(data).toMatchObject({
      width: 1536,
      height: 1024,
      padding: 0.25,
      initial: { x: 768, y: 512, scale: 1 },
      grid: { type: 1, size: 70, color: '#000000', alpha: 0.2, distance: 5, units: 'ft' },
      tokenVision: true,
      fog: { mode: 1 },
      environment: { darknessLevel: 0, globalLight: { enabled: false } },
      navigation: true,
      active: false,
      ownership: { default: 2 },
    });
    expect(data.folder).toBeUndefined();
    expect(env.folders).toEqual([]);
    expect(result).toMatchObject({
      id: 'new',
      image: 'worlds/mundo/mapas/cripta.png',
      level: { id: 'defaultLevel0000', name: 'Nivel' },
      folder: null,
    });
  });

  it('uses the given size, grid and padding, keeps the ratio and creates the folder', async () => {
    const result = await new ImageTools().createSceneFromImage({
      name: 'Bosque',
      image: 'assets/mapas/bosque.jpg',
      width: 3072,
      gridSize: 140,
      padding: 0,
      folder: 'Mapas',
    });
    expect(env.created[0]).toMatchObject({
      width: 3072,
      height: 2048,
      padding: 0,
      grid: { size: 140 },
      folder: 'f0',
    });
    expect(env.folders).toEqual([expect.objectContaining({ name: 'Mapas', type: 'Scene' })]);
    expect(result.folder).toBe('Mapas');
    // An existing folder is reused, and an empty name means no folder.
    await new ImageTools().createSceneFromImage({
      name: 'Bosque 2',
      image: 'assets/mapas/bosque.jpg',
      folder: 'Mapas',
    });
    await new ImageTools().createSceneFromImage({
      name: 'Bosque 3',
      image: 'assets/mapas/bosque.jpg',
      folder: ' ',
    });
    expect(env.folders).toHaveLength(1);
    expect(env.created[1].folder).toBe('f0');
    expect(env.created[2].folder).toBeUndefined();
  });

  it('refuses missing files, other worlds and writes when not allowed', async () => {
    env = stubFoundry({ exists: false });
    await expect(
      new ImageTools().createSceneFromImage({ name: 'x', image: 'worlds/mundo/no.png' })
    ).rejects.toThrow(/not found/);
    await expect(
      new ImageTools().createSceneFromImage({ name: 'x', image: 'worlds/otro/a.png' })
    ).rejects.toThrow(/worlds\/mundo/);
    stubFoundry({ allowWrite: false });
    await expect(
      new ImageTools().createSceneFromImage({ name: 'x', image: 'assets/a.png' })
    ).rejects.toThrow(/denied|not allowed|disabled/i);
  });

  it('falls back to Scene#background before Foundry 14', async () => {
    env = stubFoundry({ generation: 13 });
    await new ImageTools().createSceneFromImage({
      name: 'Viejo',
      image: 'assets/a.png',
      width: 100,
      height: 100,
    });
    expect(env.created[0].levels).toBeUndefined();
    expect(env.created[0].background).toEqual({ src: 'assets/a.png' });
  });
});

describe('setActorImage', () => {
  it('sets the portrait, the prototype token and placed tokens', async () => {
    const env = stubFoundry();
    const result = await new ImageTools().setActorImage({
      actor: 'ana',
      image: 'worlds/mundo/retratos/ana.png',
      tokenImage: 'worlds/mundo/tokens/ana.png',
      updatePlacedTokens: true,
    });
    expect(env.ana.img).toBe('worlds/mundo/retratos/ana.png');
    expect(env.ana.prototypeToken.texture.src).toBe('worlds/mundo/tokens/ana.png');
    expect(env.sceneUpdateTokens).toHaveBeenCalledWith('Token', [
      { _id: 't1', 'texture.src': 'worlds/mundo/tokens/ana.png' },
    ]);
    expect(result.placedTokensUpdated).toEqual([{ scene: 'Taberna', token: 't1' }]);
  });

  it('only changes the portrait by default', async () => {
    const env = stubFoundry();
    await new ImageTools().setActorImage({ actor: 'a1', image: 'assets/ana.png' });
    expect(env.ana.prototypeToken.texture.src).toBe('icons/svg/mystery-man.svg');
    expect(env.sceneUpdateTokens).not.toHaveBeenCalled();
  });
});

describe('addJournalImage and setItemImage', () => {
  it('adds an image page with caption at the end of the journal', async () => {
    const env = stubFoundry();
    const result = await new ImageTools().addJournalImage({
      journal: 'Misión del puente',
      image: 'worlds/mundo/ilustraciones/el%20puente.png',
      caption: 'El puente al amanecer',
    });
    expect(env.pageCreate).toHaveBeenCalledWith('JournalEntryPage', [
      {
        name: 'El puente al amanecer',
        type: 'image',
        src: 'worlds/mundo/ilustraciones/el%20puente.png',
        image: { caption: 'El puente al amanecer' },
        title: { show: false, level: 1 },
        sort: 300000,
      },
    ]);
    expect(result.page.caption).toBe('El puente al amanecer');
  });

  it('names an uncaptioned page after the file', async () => {
    const env = stubFoundry();
    await new ImageTools().addJournalImage({
      journal: 'j1',
      image: 'worlds/mundo/notas/el%20mapa.webp',
    });
    expect(env.pageCreate.mock.calls[0][1][0].name).toBe('el mapa');
  });

  it('changes a world item or an owned item', async () => {
    const env = stubFoundry();
    await new ImageTools().setItemImage({ item: 'Espada', image: 'assets/espada.png' });
    expect(env.sword.update).toHaveBeenCalledWith({ img: 'assets/espada.png' });
    await new ImageTools().setItemImage({ item: 'Daga', actor: 'Ana', image: 'assets/daga.png' });
    expect(env.ana.items[0].update).toHaveBeenCalledWith({ img: 'assets/daga.png' });
    await expect(
      new ImageTools().setItemImage({ item: 'Hacha', image: 'assets/a.png' })
    ).rejects.toThrow(/Item not found/);
  });
});
