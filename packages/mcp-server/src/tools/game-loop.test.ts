import { describe, expect, it, vi } from 'vitest';
import { GameLoopTools, capWaitMs, ShowToPlayersSchema, RollDiceSchema } from './game-loop.js';

function makeTools(result: unknown = { ok: true }, queryTimeoutMs = 10000) {
  const query = vi.fn(async () => result);
  const logger: any = {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    child: () => logger,
  };
  return {
    tools: new GameLoopTools({ foundryClient: { query } as any, logger, queryTimeoutMs }),
    query,
  };
}

describe('capWaitMs', () => {
  it('keeps a wait that fits, and caps one that would hit the query timeout', () => {
    expect(capWaitMs(5, 30000)).toBe(5000);
    expect(capWaitMs(60, 10000)).toBe(8000);
    expect(capWaitMs(undefined, 10000)).toBe(8000);
    expect(capWaitMs(5, 1000)).toBe(0);
  });
});

describe('game loop tools', () => {
  it('advertises the six tools', () => {
    const names = makeTools()
      .tools.getToolDefinitions()
      .map(d => d.name);
    expect(names).toEqual([
      'get-chat-log',
      'wait-for-events',
      'roll-dice',
      'show-to-players',
      'list-macros',
      'run-macro',
    ]);
  });

  it('wait-for-events does not wait on the first call, and caps later waits', async () => {
    const { tools, query } = makeTools({ events: [], lastSeq: 3 }, 10000);
    await tools.handleWaitForEvents({});
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.getEvents', { waitMs: 0 });
    await tools.handleWaitForEvents({ afterSeq: 3, waitSeconds: 30, types: ['chat'] });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.getEvents', {
      afterSeq: 3,
      types: ['chat'],
      waitMs: 8000,
    });
  });

  it('forwards rolls and macros, and surfaces a module error', async () => {
    const { tools, query } = makeTools();
    await tools.handleRollDice({ formula: ' 1d20+3 ', visibility: 'gm' });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.rollDice', {
      formula: '1d20+3',
      visibility: 'gm',
    });
    await tools.handleRunMacro({ macro: 'Luz', args: { on: true } });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.runMacro', {
      macro: 'Luz',
      args: { on: true },
    });
    const failing = makeTools({ error: 'Access denied' });
    await expect(failing.tools.handleGetChatLog({})).rejects.toThrow(/Access denied/);
  });

  it('list-macros wraps the list with a total', async () => {
    const { tools } = makeTools([{ id: 'a' }, { id: 'b' }]);
    expect(await tools.handleListMacros({})).toEqual({
      macros: [{ id: 'a' }, { id: 'b' }],
      total: 2,
    });
  });

  it('validates input before reaching Foundry', () => {
    expect(() => RollDiceSchema.parse({ formula: '' })).toThrow();
    expect(() => ShowToPlayersSchema.parse({})).toThrow();
    expect(() => ShowToPlayersSchema.parse({ image: 'a.png', journal: 'J' })).toThrow();
    expect(() => ShowToPlayersSchema.parse({ image: 'a.png', page: 'P' })).toThrow();
    expect(ShowToPlayersSchema.parse({ journal: 'J', page: 'P' })).toEqual({
      journal: 'J',
      page: 'P',
    });
  });
});
