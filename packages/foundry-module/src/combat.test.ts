import { afterEach, describe, expect, it, vi } from 'vitest';
import { CombatTools, resolveSceneTokens } from './combat.js';

function makeActor(
  hp: { value: number; max: number; temp?: number },
  extra: Record<string, any> = {}
) {
  const actor: any = {
    id: `actor-${Math.random()}`,
    system: { attributes: { hp: { temp: 0, ...hp }, ac: { value: 15 } } },
    statuses: new Set<string>(),
    update: vi.fn(async (changes: any) => {
      if ('system.attributes.hp.value' in changes)
        actor.system.attributes.hp.value = changes['system.attributes.hp.value'];
    }),
    ...extra,
  };
  return actor;
}

function makeToken(id: string, name: string, actor: any, extra: Record<string, any> = {}) {
  return {
    id,
    name,
    actor,
    actorId: actor?.id,
    hidden: false,
    parent: { id: 'scene-1' },
    ...extra,
  };
}

function stubWorld(
  tokens: any[],
  options: { system?: string; allowWrite?: boolean; combat?: any } = {}
) {
  const scene: any = { id: 'scene-1', tokens: { contents: tokens } };
  const combats = Object.assign(options.combat ? [options.combat] : [], {
    contents: options.combat ? [options.combat] : [],
    get: (id: string) => (options.combat?.id === id ? options.combat : undefined),
  });
  vi.stubGlobal('Hooks', { on: vi.fn(), callAll: vi.fn() });
  vi.stubGlobal('game', {
    ready: true,
    user: { id: 'gm', isGM: true },
    system: { id: options.system ?? 'dnd5e' },
    settings: {
      get: (_m: string, k: string) =>
        k === 'allowWriteOperations' ? (options.allowWrite ?? true) : undefined,
    },
    scenes: { current: scene, active: scene },
    combat: options.combat ?? null,
    combats,
  });
  return scene;
}

function makeCombat(combatants: any[]) {
  const combat: any = {
    id: 'c1',
    scene: { id: 'scene-1' },
    started: true,
    round: 2,
    turn: 1,
    combatants: { contents: combatants },
    turns: combatants,
    get combatant() {
      return combatants[combat.turn] ?? null;
    },
    nextTurn: vi.fn(async () => {
      combat.turn = (combat.turn + 1) % combatants.length;
    }),
    previousTurn: vi.fn(async () => undefined),
    nextRound: vi.fn(async () => undefined),
    startCombat: vi.fn(async () => undefined),
    rollAll: vi.fn(async () => undefined),
    rollNPC: vi.fn(async () => undefined),
    rollInitiative: vi.fn(async () => undefined),
    createEmbeddedDocuments: vi.fn(async () => []),
    deleteEmbeddedDocuments: vi.fn(async () => []),
    updateEmbeddedDocuments: vi.fn(async () => []),
    delete: vi.fn(async () => undefined),
  };
  return combat;
}

describe('resolveSceneTokens', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('finds tokens by id or name, ignoring case', () => {
    const a = makeToken('t1', 'Goblin jefe', makeActor({ value: 5, max: 5 }));
    stubWorld([a]);
    expect(resolveSceneTokens(['t1', 'goblin jefe'])).toEqual([a, a]);
  });

  it('refuses a name shared by several tokens, listing their ids', () => {
    stubWorld([makeToken('t1', 'Goblin', null), makeToken('t2', 'Goblin', null)]);
    expect(() => resolveSceneTokens(['Goblin'])).toThrow(/t1, t2/);
    expect(() => resolveSceneTokens(['Orco'])).toThrow(/not found/);
  });
});

describe('CombatTools state and actions', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    const perrin = makeActor({ value: 9, max: 9 });
    perrin.statuses.add('prone');
    const goblin = makeActor({ value: 7, max: 7 });
    const combatants = [
      {
        id: 'cb1',
        name: 'Perrin',
        tokenId: 't1',
        actorId: perrin.id,
        actor: perrin,
        initiative: 18,
        hasPlayerOwner: true,
        hidden: false,
        isDefeated: false,
      },
      {
        id: 'cb2',
        name: 'Goblin',
        tokenId: 't2',
        actorId: goblin.id,
        actor: goblin,
        initiative: 12,
        hasPlayerOwner: false,
        hidden: false,
        isDefeated: false,
      },
    ];
    const combat = makeCombat(combatants);
    stubWorld([makeToken('t1', 'Perrin', perrin), makeToken('t2', 'Goblin', goblin)], { combat });
    return { combat };
  }

  it('describes the combat in turn order with HP, AC, conditions and the current turn', () => {
    setup();
    const state: any = new CombatTools().getCombatState();
    expect(state).toMatchObject({ id: 'c1', round: 2, turn: 1, current: 'Goblin', started: true });
    expect(state.combatants[0]).toMatchObject({
      name: 'Perrin',
      initiative: 18,
      isNPC: false,
      hp: { value: 9, max: 9, temp: 0 },
      ac: 15,
      conditions: ['prone'],
      isCurrent: false,
    });
    expect(state.combatants[1]).toMatchObject({ name: 'Goblin', isNPC: true, isCurrent: true });
  });

  it('returns {combat: null} without a combat', () => {
    stubWorld([]);
    expect(new CombatTools().getCombatState()).toEqual({ combat: null });
  });

  it('advances turns, rolls initiative and marks defeated by token name', async () => {
    const { combat } = setup();
    const tools = new CombatTools();
    const after: any = await tools.manageCombat({ action: 'next-turn' });
    expect(combat.nextTurn).toHaveBeenCalled();
    expect(after.current).toBe('Perrin');
    await tools.manageCombat({ action: 'roll-initiative', who: 'npc' });
    expect(combat.rollNPC).toHaveBeenCalled();
    await tools.manageCombat({ action: 'roll-initiative', tokens: ['Goblin'] });
    expect(combat.rollInitiative).toHaveBeenCalledWith(['cb2']);
    await tools.manageCombat({ action: 'set-defeated', tokens: ['t2'] });
    expect(combat.updateEmbeddedDocuments).toHaveBeenCalledWith('Combatant', [
      { _id: 'cb2', defeated: true },
    ]);
  });

  it('only ends (deletes) a combat with confirm: true', async () => {
    const { combat } = setup();
    const tools = new CombatTools();
    await expect(tools.manageCombat({ action: 'end' })).rejects.toThrow(/confirm/);
    expect(combat.delete).not.toHaveBeenCalled();
    expect(await tools.manageCombat({ action: 'end', confirm: true })).toEqual({ ended: 'c1' });
  });

  it('creates a combat with the given tokens on the current scene', async () => {
    const goblin = makeActor({ value: 7, max: 7 });
    const created = makeCombat([]);
    stubWorld([makeToken('t2', 'Goblin', goblin, { hidden: true })]);
    vi.stubGlobal('Combat', { createDocuments: vi.fn(async () => [created]) });
    await new CombatTools().manageCombat({ action: 'create', tokens: ['Goblin'] });
    expect((globalThis as any).Combat.createDocuments).toHaveBeenCalledWith([
      { scene: 'scene-1', active: true },
    ]);
    expect(created.createEmbeddedDocuments).toHaveBeenCalledWith('Combatant', [
      { tokenId: 't2', sceneId: 'scene-1', actorId: goblin.id, hidden: true },
    ]);
  });

  it('refuses when write operations are disabled', async () => {
    stubWorld([], { allowWrite: false, combat: makeCombat([]) });
    await expect(new CombatTools().manageCombat({ action: 'next-turn' })).rejects.toThrow(
      /disabled/
    );
  });
});

describe('CombatTools.applyDamage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses dnd5e applyDamage with the damage type and multiplier', async () => {
    const actor = makeActor({ value: 20, max: 20 });
    actor.applyDamage = vi.fn(async () => {
      actor.system.attributes.hp.value = 15;
    });
    stubWorld([makeToken('t1', 'Ogro', actor)]);
    const r = await new CombatTools().applyDamage({
      targets: ['Ogro'],
      amount: 10,
      type: 'fire',
      multiplier: 0.5,
    });
    expect(actor.applyDamage).toHaveBeenCalledWith([{ value: 10, type: 'fire' }], {
      multiplier: 0.5,
    });
    expect(r.results[0]).toMatchObject({
      target: 'Ogro',
      before: { value: 20 },
      after: { value: 15 },
      change: -5,
      rules: 'dnd5e',
    });
  });

  it('passes a bare number to dnd5e when no type is given', async () => {
    const actor = makeActor({ value: 20, max: 20 });
    actor.applyDamage = vi.fn(async () => undefined);
    stubWorld([makeToken('t1', 'Ogro', actor)]);
    await new CombatTools().applyDamage({ targets: ['t1'], amount: 4 });
    expect(actor.applyDamage).toHaveBeenCalledWith(4, { multiplier: 1 });
  });

  it('changes HP directly in other systems, clamped to 0..max, healing with type healing', async () => {
    const actor = makeActor({ value: 6, max: 10 });
    stubWorld([makeToken('t1', 'Guardia', actor)], { system: 'pf2e' });
    const tools = new CombatTools();
    let r = await tools.applyDamage({ targets: ['Guardia'], amount: 50 });
    expect(r.results[0]).toMatchObject({ after: { value: 0 }, rules: 'plain' });
    r = await tools.applyDamage({ targets: ['Guardia'], amount: 30, type: 'healing' });
    expect(r.results[0]!.after.value).toBe(10);
  });

  it('refuses targets without hit points and bad amounts', async () => {
    stubWorld([makeToken('t1', 'Puerta', { system: {} })]);
    const tools = new CombatTools();
    await expect(tools.applyDamage({ targets: ['Puerta'], amount: 3 })).rejects.toThrow(
      /no hit points/
    );
    await expect(tools.applyDamage({ targets: ['Puerta'], amount: -1 })).rejects.toThrow(/amount/);
  });
});
