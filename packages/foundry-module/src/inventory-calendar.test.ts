import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./data-access.js', () => ({ currentScene: () => (globalThis as any).__scene }));
vi.mock('./permissions.js', () => ({
  permissionManager: {
    checkWritePermission: () => ({ allowed: (globalThis as any).__allowWrite !== false }),
    auditPermissionCheck: () => undefined,
  },
}));

import { InventoryCalendar, resolveActor } from './inventory-calendar.js';

function item(id: string, name: string, type: string, quantity: number, extra: any = {}) {
  const it: any = {
    id,
    name,
    type,
    system: { quantity, equipped: true, attuned: true, ...extra },
    _stats: { compendiumSource: extra.origin ?? null },
    toObject: () => ({ _id: id, name, type, system: { ...it.system } }),
    update: vi.fn(async (u: any) => {
      if ('system.quantity' in u) it.system.quantity = u['system.quantity'];
    }),
    delete: vi.fn(async () => {
      it.__deleted = true;
    }),
  };
  return it;
}

function actor(id: string, name: string, items: any[], currency: any = {}) {
  const a: any = {
    id,
    uuid: `Actor.${id}`,
    name,
    items,
    system: { currency: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...currency } },
    created: [] as any[],
    createEmbeddedDocuments: vi.fn(async (_t: string, data: any[]) => {
      const made = data.map((d, i) => ({ ...d, id: `new${i}` }));
      a.created.push(...made);
      return made;
    }),
    update: vi.fn(async (u: any) => {
      if (u['system.currency']) a.system.currency = u['system.currency'];
    }),
  };
  return a;
}

function setup() {
  const daga = item('i1', 'Daga', 'weapon', 3);
  const bolsa = item('i2', 'Bolsa', 'loot', 1);
  const furia = item('i3', 'Furia', 'feat', 1);
  const pnj = actor('a1', 'Mercader', [daga, bolsa, furia], { gp: 20 });
  const pj = actor('a2', 'Randal', [], { gp: 1 });
  const tokenActor = actor('t1a', 'Guardia', [item('i9', 'Llave', 'loot', 1)]);
  (globalThis as any).__scene = { tokens: [{ id: 't1', name: 'Guardia', actor: tokenActor }] };
  (globalThis as any).game = {
    actors: {
      get: (id: string) => [pnj, pj].find(a => a.id === id),
      getName: (n: string) => [pnj, pj].find(a => a.name === n),
      [Symbol.iterator]: function* () {
        yield pnj;
        yield pj;
      },
    },
  };
  return { pnj, pj, daga, bolsa, tokenActor };
}

afterEach(() => {
  delete (globalThis as any).game;
  delete (globalThis as any).__scene;
  delete (globalThis as any).__allowWrite;
});

describe('transferItem', () => {
  it('moves part of a stack, unequipped, and keeps the rest', async () => {
    const { pj, daga } = setup();
    const r = await new InventoryCalendar().transferItem({
      from: 'Mercader',
      to: 'Randal',
      item: 'daga',
      quantity: 2,
    });
    expect(r.item).toMatchObject({ name: 'Daga', quantity: 2, stacked: false });
    expect(pj.created[0].system).toMatchObject({ quantity: 2, equipped: false, attuned: false });
    expect(daga.system.quantity).toBe(1);
    expect(daga.delete).not.toHaveBeenCalled();
  });

  it('deletes the source item when the whole stack moves, and moves coins', async () => {
    const { pnj, pj, bolsa } = setup();
    const r = await new InventoryCalendar().transferItem({
      from: 'a1',
      to: 'a2',
      item: 'Bolsa',
      currency: { gp: 5 },
    });
    expect(bolsa.delete).toHaveBeenCalled();
    expect(r.currency).toEqual({ gp: 5 });
    expect(pnj.system.currency.gp).toBe(15);
    expect(pj.system.currency.gp).toBe(6);
  });

  it('prefers a token of the current scene and refuses non-physical items', async () => {
    const { tokenActor } = setup();
    expect(resolveActor('Guardia')).toBe(tokenActor);
    await expect(
      new InventoryCalendar().transferItem({ from: 'Mercader', to: 'Randal', item: 'Furia' })
    ).rejects.toThrow(/not a physical object/);
    await expect(
      new InventoryCalendar().transferItem({
        from: 'Mercader',
        to: 'Randal',
        item: 'Daga',
        quantity: 9,
      })
    ).rejects.toThrow(/only has 3/);
    await expect(
      new InventoryCalendar().transferItem({ from: 'Mercader', to: 'Randal', currency: { gp: 50 } })
    ).rejects.toThrow(/only has 20 gp/);
  });

  it('needs write permission', async () => {
    setup();
    (globalThis as any).__allowWrite = false;
    await expect(
      new InventoryCalendar().transferItem({ from: 'Mercader', to: 'Randal', item: 'Daga' })
    ).rejects.toThrow();
  });
});

describe('manageCalendar', () => {
  function calendarGame(miniActive: boolean) {
    const settings: Record<string, any> = { 'wgtgm-mini-calendar.savedCalendars': {} };
    const months = [
      { name: 'Primero', days: 30 },
      { name: 'Segundo', days: 28 },
    ];
    const cal = {
      name: 'Prueba',
      years: { yearZero: 1000 },
      months: { values: months },
      timeToComponents: (t: number) => ({
        year: 0,
        month: 0,
        dayOfMonth: Math.floor(t / 86400),
        hour: 0,
        minute: 0,
        second: 0,
      }),
      // Como CalendarData: años desde yearZero y día del año («day»), no mes + día.
      componentsToTime: (c: any) => (c.year * 58 + c.day) * 86400 + c.hour * 3600,
    };
    const time: any = {
      worldTime: 0,
      calendar: cal,
      set: vi.fn(async (s: number) => (time.worldTime = s)),
    };
    (globalThis as any).game = {
      time,
      modules: { get: () => ({ active: miniActive }) },
      settings: {
        get: (m: string, k: string) => settings[`${m}.${k}`],
        set: vi.fn(async (m: string, k: string, v: any) => (settings[`${m}.${k}`] = v)),
        menus: { get: () => undefined },
      },
    };
    return { settings, time };
  }

  it('reads and sets the date with 1-based month and day', async () => {
    const { time } = calendarGame(true);
    const ic = new InventoryCalendar();
    const now = await ic.manageCalendar({ action: 'get' });
    expect(now.date).toMatchObject({ year: 1000, month: 1, monthName: 'Primero', day: 1 });
    const r = await ic.manageCalendar({ action: 'set-date', date: { month: 2, day: 3, hour: 8 } });
    expect(time.set).toHaveBeenCalledWith((30 + 2) * 86400 + 8 * 3600);
    expect(r.before).toMatchObject({ month: 1 });
    await expect(
      ic.manageCalendar({ action: 'set-date', date: { month: 2, day: 29 } })
    ).rejects.toThrow(/1-28/);
    await ic.manageCalendar({ action: 'set-date', date: { year: 1002, month: 1, day: 1 } });
    // El simulacro no guarda la hora: avanza los días que faltan y conserva las 8:00 del reloj.
    expect(time.set).toHaveBeenLastCalledWith(2 * 58 * 86400 + 8 * 3600);
  });

  it('saves a custom calendar into Mini Calendar, or refuses when it is not active', async () => {
    const { settings } = calendarGame(true);
    const cal = {
      name: 'Calendario de Eana',
      months: { values: [{ name: 'Gelidar', days: 30 }] },
      moons: [],
    };
    const r = await new InventoryCalendar().manageCalendar({
      action: 'set-calendar',
      calendar: cal,
    });
    expect(r).toMatchObject({ saved: 'calendario-de-eana', months: 1, reloadRequired: true });
    expect(settings['wgtgm-mini-calendar.calendarSource']).toBe('calendario-de-eana');
    expect(settings['wgtgm-mini-calendar.savedCalendars']['calendario-de-eana']).toBe(cal);
    calendarGame(false);
    await expect(
      new InventoryCalendar().manageCalendar({ action: 'set-calendar', calendar: cal })
    ).rejects.toThrow(/not active/);
  });
});
