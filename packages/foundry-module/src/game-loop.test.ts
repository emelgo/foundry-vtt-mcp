import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameLoop, htmlToText, summarizeMessage, EVENT_BUFFER_SIZE } from './game-loop.js';

function stubGame(extra: Record<string, any> = {}, allowWrite = true) {
  const hooks: Record<string, Array<(...args: any[]) => any>> = {};
  vi.stubGlobal('Hooks', {
    on: vi.fn((name: string, fn: (...args: any[]) => any) => (hooks[name] ??= []).push(fn)),
    callAll: vi.fn(),
  });
  const users = Object.assign(
    [
      { id: 'gm', name: 'Claude', isGM: true },
      { id: 'u-ana', name: 'Ana' },
      { id: 'u-bruno', name: 'Bruno' },
    ],
    {
      get(id: string) {
        return (this as any[]).find(u => u.id === id);
      },
    }
  );
  vi.stubGlobal('game', {
    ready: true,
    user: users[0],
    users,
    settings: {
      get: (_m: string, k: string) => (k === 'allowWriteOperations' ? allowWrite : undefined),
    },
    ...extra,
  });
  return hooks;
}

describe('htmlToText', () => {
  it('strips tags, keeps line breaks and decodes entities', () => {
    expect(htmlToText('<p>Hola <strong>Ana</strong> &amp; Bruno</p><p>Adiós&nbsp;ya</p>')).toBe(
      'Hola Ana & Bruno\nAdiós ya'
    );
  });
  it('drops scripts and truncates long text', () => {
    expect(htmlToText('<script>alert(1)</script>ok')).toBe('ok');
    expect(htmlToText('a'.repeat(20), 5)).toBe('aaaaa…');
  });
  it('returns empty text for non-strings', () => {
    expect(htmlToText(undefined)).toBe('');
  });
});

describe('summarizeMessage', () => {
  beforeEach(() => stubGame());
  afterEach(() => vi.unstubAllGlobals());

  it('keeps speaker, whisper names, roll totals and only the kept dice', () => {
    const summary = summarizeMessage({
      id: 'm1',
      timestamp: Date.UTC(2026, 11, 1, 12),
      author: { name: 'Ana' },
      speaker: { alias: 'Perrin', actor: 'a1' },
      content: '<p>Ataco al goblin</p>',
      whisper: ['gm'],
      rolls: [
        {
          formula: '2d20kh + 5',
          total: 22,
          dice: [
            {
              faces: 20,
              results: [
                { result: 17, active: true },
                { result: 4, active: false, discarded: true },
              ],
            },
          ],
        },
      ],
      flags: { dnd5e: { roll: { type: 'attack' } } },
    });
    expect(summary).toEqual({
      id: 'm1',
      time: '2026-12-01T12:00:00.000Z',
      author: 'Ana',
      speaker: 'Perrin',
      actorId: 'a1',
      content: 'Ataco al goblin',
      whisperTo: ['Claude'],
      rolls: [{ formula: '2d20kh + 5', total: 22, dice: [{ faces: 20, results: [17] }] }],
      rollType: 'attack',
    });
  });
});

describe('GameLoop events', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('buffers chat, combat turns and player token moves from Foundry hooks (GM only)', () => {
    const hooks = stubGame();
    const loop = new GameLoop();
    loop.start();
    loop.start(); // idempotent
    expect(hooks.createChatMessage).toHaveLength(1);

    hooks.createChatMessage[0]({ id: 'm1', content: 'Hola', speaker: {} });
    hooks.updateCombat[0](
      {
        id: 'c1',
        round: 2,
        turn: 0,
        combatant: { name: 'Goblin', actorId: 'a9', tokenId: 't9', hasPlayerOwner: false },
      },
      { turn: 0 }
    );
    hooks.updateCombat[0]({ id: 'c1' }, { flags: {} }); // not a turn change: ignored
    hooks.updateToken[0](
      { id: 't1', name: 'Perrin', x: 100, y: 200, parent: { id: 's1' } },
      { x: 100 },
      {},
      'u-ana'
    );
    hooks.updateToken[0]({ id: 't2' }, { x: 5 }, {}, 'gm'); // the bridge's own move: ignored

    const types = (loop as any).events.map((e: any) => e.type);
    expect(types).toEqual(['chat', 'combat-turn', 'token-move']);
    expect((loop as any).events[1].data).toMatchObject({
      combatant: 'Goblin',
      round: 2,
      isNPC: true,
    });
    expect((loop as any).events[2].data).toMatchObject({
      name: 'Perrin',
      by: 'Ana',
      x: 100,
      y: 200,
    });
  });

  it('does not listen on a player client', () => {
    const hooks = stubGame({ user: { id: 'u-ana', name: 'Ana', isGM: false } });
    new GameLoop().start();
    expect(hooks.createChatMessage).toBeUndefined();
  });

  it('without afterSeq returns the latest events and lastSeq at once', async () => {
    stubGame();
    const loop = new GameLoop();
    loop.push('chat', { content: 'a' });
    loop.push('chat', { content: 'b' });
    const r = await loop.getEvents({ waitMs: 5000 });
    expect(r.events.map(e => e.data.content)).toEqual(['a', 'b']);
    expect(r.lastSeq).toBe(2);
    expect(r.waitedMs).toBe(0);
  });

  it('returns new events after afterSeq immediately, without waiting', async () => {
    stubGame();
    const loop = new GameLoop();
    loop.push('chat', { content: 'a' });
    loop.push('token-move', { name: 'x' });
    const r = await loop.getEvents({ afterSeq: 1, waitMs: 5000 });
    expect(r.events.map(e => e.type)).toEqual(['token-move']);
    expect(r.lastSeq).toBe(2);
  });

  it('waits for the next matching event and wakes as soon as it arrives', async () => {
    stubGame();
    const loop = new GameLoop();
    const pending = loop.getEvents({ afterSeq: 0, waitMs: 10000, types: ['combat-turn'] });
    await vi.advanceTimersByTimeAsync(1000);
    loop.push('chat', { content: 'ignored type' });
    await vi.advanceTimersByTimeAsync(1000);
    loop.push('combat-turn', { combatant: 'Goblin' });
    const r = await pending;
    expect(r.events.map(e => e.type)).toEqual(['combat-turn']);
    expect(r.lastSeq).toBe(2);
  });

  it('returns empty after the wait when nothing happens', async () => {
    stubGame();
    const loop = new GameLoop();
    const pending = loop.getEvents({ afterSeq: 0, waitMs: 3000 });
    await vi.advanceTimersByTimeAsync(3000);
    const r = await pending;
    expect(r.events).toEqual([]);
    expect(r.lastSeq).toBe(0);
  });

  it('keeps only the newest events and reports missed ones', async () => {
    stubGame();
    const loop = new GameLoop();
    for (let i = 0; i < EVENT_BUFFER_SIZE + 10; i++) loop.push('chat', { i });
    const r = await loop.getEvents({ afterSeq: 1, limit: 5 });
    expect(r.missed).toBe(true);
    expect(r.bufferStart).toBe(11);
    expect(r.events[0].seq).toBe(11);
  });
});

describe('GameLoop.getChatLog', () => {
  afterEach(() => vi.unstubAllGlobals());

  const messages = ['m1', 'm2', 'm3'].map((id, i) => ({
    id,
    content: `<p>${id}</p>`,
    speaker: {},
    timestamp: i + 1,
  }));

  it('returns the last messages, oldest first, and the lastId to continue from', () => {
    stubGame({ messages: { contents: messages } });
    const r = new GameLoop().getChatLog({ limit: 2 });
    expect(r.messages.map(m => m.content)).toEqual(['m2', 'm3']);
    expect(r).toMatchObject({ total: 3, lastId: 'm3' });
  });

  it('returns only messages after sinceId, and refuses an unknown id', () => {
    stubGame({ messages: { contents: messages } });
    const loop = new GameLoop();
    expect(loop.getChatLog({ sinceId: 'm1' }).messages.map(m => m.id)).toEqual(['m2', 'm3']);
    expect(() => loop.getChatLog({ sinceId: 'nope' })).toThrow(/not found/);
  });
});

describe('GameLoop.rollDice', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubRoll(total: number) {
    const toMessage = vi.fn(async () => ({ id: 'msg-1' }));
    class FakeRoll {
      static validate = vi.fn((f: string) => !f.includes('??'));
      formula: string;
      total = total;
      dice = [{ faces: 20, results: [{ result: 15, active: true }] }];
      constructor(f: string) {
        this.formula = f;
      }
      async evaluate() {
        return this;
      }
      toMessage = toMessage;
    }
    vi.stubGlobal('Roll', FakeRoll);
    vi.stubGlobal('ChatMessage', { getSpeaker: () => ({ alias: 'Claude' }) });
    return toMessage;
  }

  it('rolls and posts with a v14 message mode', async () => {
    stubGame();
    vi.stubGlobal('CONFIG', {
      ChatMessage: { modes: { public: {}, gm: {}, blind: {}, self: {} } },
    });
    const toMessage = stubRoll(20);
    const r = await new GameLoop().rollDice({
      formula: '1d20+5',
      flavor: 'Percepción',
      visibility: 'gm',
    });
    expect(toMessage).toHaveBeenCalledWith(
      { speaker: { alias: 'Claude' }, flavor: 'Percepción' },
      { messageMode: 'gm' }
    );
    expect(r).toEqual({
      formula: '1d20+5',
      total: 20,
      dice: [{ faces: 20, results: [15] }],
      visibility: 'gm',
      messageId: 'msg-1',
    });
  });

  it('uses the legacy roll mode on v13 and a free speaker name with alias', async () => {
    stubGame();
    vi.stubGlobal('CONFIG', {});
    const toMessage = stubRoll(7);
    await new GameLoop().rollDice({ formula: '2d6', visibility: 'blind', alias: 'La niebla' });
    expect(toMessage).toHaveBeenCalledWith(
      { speaker: { scene: null, actor: null, token: null, alias: 'La niebla' } },
      { rollMode: 'blindroll' }
    );
  });

  it('refuses invalid formulas, unknown visibility and disabled writes', async () => {
    stubGame();
    vi.stubGlobal('CONFIG', {});
    stubRoll(1);
    const loop = new GameLoop();
    await expect(loop.rollDice({ formula: '1d??' })).rejects.toThrow(/Invalid dice formula/);
    await expect(loop.rollDice({ formula: '1d6', visibility: 'all' as any })).rejects.toThrow(
      /visibility/
    );
    vi.unstubAllGlobals();
    stubGame({}, false);
    stubRoll(1);
    await expect(new GameLoop().rollDice({ formula: '1d6' })).rejects.toThrow(/disabled/);
  });
});

describe('GameLoop.showToPlayers', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    const page = { id: 'p1', name: 'Mapa del tesoro' };
    const entry = { id: 'j1', name: 'Pistas', pages: { contents: [page] } };
    const journal = Object.assign([entry], {
      get: (id: string) => (id === 'j1' ? entry : undefined),
    });
    stubGame({ journal });
    const Journal = { show: vi.fn(async () => entry), showImage: vi.fn() };
    vi.stubGlobal('foundry', { documents: { collections: { Journal } } });
    return { Journal, entry, page };
  }

  it('shows an image to chosen players by name', async () => {
    const { Journal } = setup();
    const r = await new GameLoop().showToPlayers({
      image: 'maps/cueva.webp',
      title: 'La cueva',
      users: ['ana'],
    });
    expect(Journal.showImage).toHaveBeenCalledWith('maps/cueva.webp', {
      users: ['u-ana'],
      title: 'La cueva',
    });
    expect(r).toEqual({ shown: 'image', to: ['Ana'] });
  });

  it('shows one page of a journal found by name, forcing it past permissions', async () => {
    const { Journal, page } = setup();
    const r = await new GameLoop().showToPlayers({
      journal: 'pistas',
      page: 'Mapa del tesoro',
      force: true,
    });
    expect(Journal.show).toHaveBeenCalledWith(page, { force: true, users: [] });
    expect(r).toEqual({ shown: 'page', to: 'all', name: 'Mapa del tesoro' });
  });

  it('refuses unknown users, journals and pages', async () => {
    setup();
    const loop = new GameLoop();
    await expect(loop.showToPlayers({ image: 'x.png', users: ['Nadie'] })).rejects.toThrow(
      /User not found/
    );
    await expect(loop.showToPlayers({ journal: 'Otro' })).rejects.toThrow(/Journal not found/);
    await expect(loop.showToPlayers({ journal: 'Pistas', page: 'X' })).rejects.toThrow(
      /Page not found/
    );
  });
});

describe('GameLoop macros', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(allowWrite = true) {
    const execute = vi.fn(async (scope: any) => ({ dano: scope.dano * 2 }));
    const playerExecute = vi.fn(async () => 'should never run');
    const gm = { id: 'gm', name: 'Claude', isGM: true };
    const macro = {
      id: 'mac1',
      name: 'Doble daño',
      type: 'script',
      folder: { name: 'Combate' },
      author: gm,
      execute,
    };
    // A macro made by a player (author stored as an id) and one whose author was deleted.
    const playerMacro = {
      id: 'mac2',
      name: 'Saludo',
      type: 'script',
      folder: null,
      author: 'u-ana',
      execute: playerExecute,
    };
    const orphan = {
      id: 'mac3',
      name: 'Huérfana',
      type: 'chat',
      folder: null,
      _source: { author: 'gone' },
      execute: playerExecute,
    };
    const list = [macro, playerMacro, orphan];
    const macros = Object.assign(list, {
      get: (id: string) => list.find(m => m.id === id),
    });
    stubGame({ macros }, allowWrite);
    return { execute, playerExecute };
  }

  it('lists macros with their author and whether they can run', () => {
    setup();
    expect(new GameLoop().listMacros()).toEqual([
      {
        id: 'mac1',
        name: 'Doble daño',
        type: 'script',
        folder: 'Combate',
        author: 'Claude',
        runnable: true,
      },
      { id: 'mac2', name: 'Saludo', type: 'script', folder: null, author: 'Ana', runnable: false },
      { id: 'mac3', name: 'Huérfana', type: 'chat', folder: null, author: null, runnable: false },
    ]);
  });

  it('searches by name or by exact id', () => {
    setup();
    const loop = new GameLoop();
    expect(loop.listMacros({ search: 'daño' }).map(m => m.id)).toEqual(['mac1']);
    expect(loop.listMacros({ search: 'mac2' }).map(m => m.id)).toEqual(['mac2']);
  });

  it('runs a GM macro by id or Macro.<id> uuid, with args as scope and as args', async () => {
    const { execute } = setup();
    const loop = new GameLoop();
    const r = await loop.runMacro({ macro: 'mac1', args: { dano: 4 } });
    expect(execute).toHaveBeenCalledWith({ dano: 4, args: { dano: 4 } });
    expect(r).toEqual({ id: 'mac1', name: 'Doble daño', type: 'script', result: { dano: 8 } });
    await loop.runMacro({ macro: 'Macro.mac1', args: { dano: 1 } });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('refuses a name, pointing to the id', async () => {
    const { execute } = setup();
    await expect(new GameLoop().runMacro({ macro: 'doble daño' })).rejects.toThrow(
      /macro id, not a name.*mac1/
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it('never runs a macro made by a player or by a deleted user', async () => {
    const { playerExecute } = setup();
    const loop = new GameLoop();
    await expect(loop.runMacro({ macro: 'mac2' })).rejects.toThrow(/created by a GM.*Ana/);
    await expect(loop.runMacro({ macro: 'mac3' })).rejects.toThrow(/unknown or deleted user/);
    expect(playerExecute).not.toHaveBeenCalled();
  });

  it('refuses unknown macros and disabled writes', async () => {
    setup();
    await expect(new GameLoop().runMacro({ macro: 'nada' })).rejects.toThrow(/Macro not found/);
    vi.unstubAllGlobals();
    const { execute } = setup(false);
    await expect(new GameLoop().runMacro({ macro: 'mac1' })).rejects.toThrow(/disabled/);
    expect(execute).not.toHaveBeenCalled();
  });
});
