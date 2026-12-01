import { afterEach, describe, expect, it, vi } from 'vitest';
import { CampaignCodexTools, findCodexSheet } from './campaign-codex.js';

function sheet(id: string, name: string, type: string, data: Record<string, any> = {}) {
  const doc: any = {
    id,
    uuid: `JournalEntry.${id}`,
    name,
    flags: { 'campaign-codex': { type, data } },
    getFlag: (_m: string, key: string) =>
      key === 'type' ? doc.flags['campaign-codex'].type : doc.flags['campaign-codex'].data,
    setFlag: vi.fn(async (_m: string, key: string, value: any) => {
      if (key === 'data') doc.flags['campaign-codex'].data = value;
      else if (key.startsWith('data.')) doc.flags['campaign-codex'].data[key.slice(5)] = value;
    }),
    update: vi.fn(async () => doc),
  };
  return doc;
}

function setup(options: { active?: boolean; allowWrite?: boolean; journals?: any[] } = {}) {
  const journals = options.journals ?? [];
  const created: any[] = [];
  const make = (type: string) =>
    vi.fn(async (...args: any[]) => {
      const name = type === 'npc' ? args[1] : args[0];
      const doc = sheet(
        `new${created.length}`,
        name,
        type,
        type === 'npc' ? { linkedActor: args[0]?.uuid ?? null } : {}
      );
      created.push(doc);
      journals.push(doc);
      return doc;
    });
  const manager: any = {
    createNPCJournal: make('npc'),
    createLocationJournal: make('location'),
    createShopJournal: make('shop'),
    createRegionJournal: make('region'),
    createGroupJournal: make('group'),
    createQuestJournal: make('quest'),
    linkLocationToNPC: vi.fn(async () => undefined),
    linkRegionToLocation: vi.fn(async () => undefined),
    linkShopToNPC: vi.fn(async () => undefined),
    addItemToShop: vi.fn(async (shop: any, item: any, qty: number) => {
      const data = shop.flags['campaign-codex'].data;
      data.inventory = [...(data.inventory ?? []), { name: item.name, quantity: qty }];
    }),
  };
  const helper = {
    get: vi.fn(() => '<p>Una posada <b>cálida</b>.</p>'),
    set: vi.fn(async () => undefined),
  };
  const actors = Object.assign([{ id: 'a1', uuid: 'Actor.a1', name: 'Mahachiri' }], {
    get: (id: string) =>
      id === 'a1' ? { id: 'a1', uuid: 'Actor.a1', name: 'Mahachiri' } : undefined,
  });
  vi.stubGlobal('Hooks', { on: vi.fn(), callAll: vi.fn() });
  vi.stubGlobal('game', {
    ready: true,
    user: { isGM: true },
    settings: {
      get: (_m: string, k: string) =>
        k === 'allowWriteOperations' ? (options.allowWrite ?? true) : undefined,
    },
    modules: {
      get: () => ({ active: options.active ?? true, api: { journalContentHelper: helper } }),
    },
    campaignCodex: manager,
    journal: { contents: journals },
    actors,
    items: Object.assign([{ documentName: 'Item', id: 'i1', name: 'Cuerda' }], {
      get: () => undefined,
    }),
  });
  vi.stubGlobal('CONST', { DOCUMENT_OWNERSHIP_LEVELS: { OBSERVER: 2 } });
  vi.stubGlobal('foundry', { utils: { deepClone: (v: any) => JSON.parse(JSON.stringify(v)) } });
  vi.stubGlobal(
    'fromUuid',
    vi.fn(async (uuid: string) => {
      if (uuid.startsWith('Compendium.')) return { documentName: 'Item', name: 'Espada larga' };
      if (uuid === 'Actor.a1') return { name: 'Mahachiri' };
      return journals.find(j => j.uuid === uuid) ?? null;
    })
  );
  vi.stubGlobal('showdown', {
    Converter: class {
      makeHtml(md: string) {
        return `<h1>${md.replace(/^# /, '')}</h1>`;
      }
    },
  });
  return { manager, helper, journals, created };
}

describe('CampaignCodexTools', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists sheets by type and name, ignoring plain journals', () => {
    const plainJournal = { id: 'x', name: 'Notas', getFlag: () => undefined };
    setup({
      journals: [sheet('p', 'La Posada', 'location'), sheet('n', 'Posadero', 'npc'), plainJournal],
    });
    const tools = new CampaignCodexTools();
    expect(tools.listSheets().map(s => s.name)).toEqual(['La Posada', 'Posadero']);
    expect(tools.listSheets({ type: 'npc' })).toEqual([
      { uuid: 'JournalEntry.n', name: 'Posadero', type: 'npc' },
    ]);
    expect(tools.listSheets({ search: 'posada' })).toHaveLength(1);
  });

  it('refuses everything when Campaign Codex is not active', () => {
    setup({ active: false });
    expect(() => new CampaignCodexTools().listSheets()).toThrow(/not active/);
  });

  it('finds sheets by uuid, id or name and refuses ambiguous names', () => {
    setup({
      journals: [
        sheet('a', 'Guardia', 'npc'),
        sheet('b', 'Guardia', 'npc'),
        sheet('c', 'Torre', 'location'),
      ],
    });
    expect(findCodexSheet('JournalEntry.c').name).toBe('Torre');
    expect(findCodexSheet('torre').id).toBe('c');
    expect(() => findCodexSheet('Guardia')).toThrow(/JournalEntry.a, JournalEntry.b/);
  });

  it('reads a sheet: description as text, links by name and shop inventory', async () => {
    const npc = sheet('n', 'Posadero', 'npc');
    const shop = sheet('s', 'La Tienda', 'shop', {
      linkedNPCs: ['JournalEntry.n'],
      inventory: [{ name: 'Cuerda', quantity: 3 }],
      markup: 1.5,
    });
    setup({ journals: [npc, shop] });
    const r = await new CampaignCodexTools().getSheet({ sheet: 'La Tienda' });
    expect(r).toEqual({
      uuid: 'JournalEntry.s',
      name: 'La Tienda',
      type: 'shop',
      description: 'Una posada cálida.',
      links: { linkedNPCs: [{ uuid: 'JournalEntry.n', name: 'Posadero' }] },
      inventory: [{ name: 'Cuerda', quantity: 3, infinite: false }],
      markup: 1.5,
    });
  });

  it('creates an NPC linked to an actor, with a Markdown description, visible to players', async () => {
    const { manager, helper, created } = setup();
    const r = await new CampaignCodexTools().createSheet({
      type: 'npc',
      name: 'Mahachiri (ficha)',
      actor: 'mahachiri',
      description: '# Archimago',
      format: 'markdown',
      playersCanSee: true,
    });
    expect(manager.createNPCJournal).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a1' }),
      'Mahachiri (ficha)',
      false
    );
    expect(helper.set).toHaveBeenCalledWith(created[0], 'info', '<h1>Archimago</h1>');
    expect(created[0].update).toHaveBeenCalledWith({ 'ownership.default': 2 });
    expect(r).toEqual({ uuid: 'JournalEntry.new0', name: 'Mahachiri (ficha)', type: 'npc' });
  });

  it('creates each sheet type through its manager method and refuses an unknown actor', async () => {
    const { manager } = setup();
    const tools = new CampaignCodexTools();
    for (const type of ['location', 'shop', 'region', 'group', 'quest'] as const) {
      await tools.createSheet({ type, name: `Nuevo ${type}` });
    }
    expect(manager.createRegionJournal).toHaveBeenCalledWith('Nuevo region');
    expect(manager.createQuestJournal).toHaveBeenCalledWith('Nuevo quest');
    await expect(tools.createSheet({ type: 'npc', name: 'X', actor: 'Nadie' })).rejects.toThrow(
      /Actor not found/
    );
  });

  it('links through the right manager method in its argument order', async () => {
    const npc = sheet('n', 'Posadero', 'npc');
    const loc = sheet('l', 'La Posada', 'location');
    const reg = sheet('r', 'Valle Helado', 'region');
    const { manager } = setup({ journals: [npc, loc, reg] });
    const tools = new CampaignCodexTools();
    await tools.linkSheets({ from: 'Posadero', to: 'La Posada' });
    expect(manager.linkLocationToNPC).toHaveBeenCalledWith(loc, npc);
    await tools.linkSheets({ from: 'La Posada', to: 'Valle Helado' });
    expect(manager.linkRegionToLocation).toHaveBeenCalledWith(reg, loc);
  });

  it('adds a sheet to a group as a member, and refuses unsupported pairs', async () => {
    const group = sheet('g', 'Culto del Invierno', 'group', { members: [] });
    const npc = sheet('n', 'Cultista', 'npc');
    const quest = sheet('q', 'Rescate', 'quest');
    setup({ journals: [group, npc, quest] });
    const tools = new CampaignCodexTools();
    expect(await tools.linkSheets({ from: 'Cultista', to: 'Culto del Invierno' })).toMatchObject({
      as: 'group member',
    });
    expect(group.flags['campaign-codex'].data.members).toEqual(['JournalEntry.n']);
    await expect(tools.linkSheets({ from: 'Cultista', to: 'Rescate' })).rejects.toThrow(
      /cannot link npc and quest/
    );
  });

  it('stocks a shop by compendium uuid and world item name, with markup', async () => {
    const shop = sheet('s', 'Herrería', 'shop', { inventory: [], markup: 1 });
    const { manager } = setup({ journals: [shop] });
    const r = await new CampaignCodexTools().addShopItems({
      shop: 'Herrería',
      items: [{ uuid: 'Compendium.dnd5e.items.Item.abc', quantity: 2 }, { name: 'cuerda' }],
      markup: 1.2,
    });
    expect(manager.addItemToShop).toHaveBeenCalledTimes(2);
    expect(r).toEqual({
      shop: 'Herrería',
      added: [
        { name: 'Espada larga', quantity: 2 },
        { name: 'Cuerda', quantity: 1 },
      ],
      inventorySize: 2,
      markup: 1.2,
    });
  });

  it('refuses stocking a non-shop, a missing item and disabled writes', async () => {
    setup({ journals: [sheet('l', 'La Posada', 'location'), sheet('s', 'Herrería', 'shop')] });
    const tools = new CampaignCodexTools();
    await expect(
      tools.addShopItems({ shop: 'La Posada', items: [{ name: 'Cuerda' }] })
    ).rejects.toThrow(/not a shop/);
    await expect(
      tools.addShopItems({ shop: 'Herrería', items: [{ name: 'Nada' }] })
    ).rejects.toThrow(/Item not found/);
    vi.unstubAllGlobals();
    setup({ allowWrite: false });
    await expect(
      new CampaignCodexTools().createSheet({ type: 'location', name: 'X' })
    ).rejects.toThrow(/disabled/);
  });
});
