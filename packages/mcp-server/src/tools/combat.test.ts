import { describe, expect, it, vi } from 'vitest';
import { CombatTools, ManageCombatSchema, ApplyDamageSchema } from './combat.js';
import { DiceRollTools } from './dice-roll.js';

const logger: any = {
  info: vi.fn(),
  debug: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  child: () => logger,
};

describe('combat tools', () => {
  it('advertises the three tools and forwards validated calls', async () => {
    const query = vi.fn(async () => ({ id: 'c1' }));
    const tools = new CombatTools({ foundryClient: { query } as any, logger });
    expect(tools.getToolDefinitions().map(d => d.name)).toEqual([
      'get-combat-state',
      'manage-combat',
      'apply-damage',
    ]);
    await tools.handleManageCombat({ action: 'roll-initiative', who: 'npc' });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.manageCombat', {
      action: 'roll-initiative',
      who: 'npc',
    });
    await tools.handleApplyDamage({ targets: ['Ogro'], amount: 8, type: 'fire' });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.applyDamage', {
      targets: ['Ogro'],
      amount: 8,
      type: 'fire',
    });
  });

  it('validates before reaching Foundry', () => {
    expect(() => ManageCombatSchema.parse({ action: 'end' })).toThrow(/confirm/);
    expect(() => ManageCombatSchema.parse({ action: 'add' })).toThrow(/tokens/);
    expect(ManageCombatSchema.parse({ action: 'end', confirm: true })).toEqual({
      action: 'end',
      confirm: true,
    });
    expect(() => ApplyDamageSchema.parse({ targets: [], amount: 3 })).toThrow();
    expect(() => ApplyDamageSchema.parse({ targets: ['a'], amount: -2 })).toThrow();
  });
});

describe('request-player-rolls default visibility', () => {
  const base = { rollType: 'skill', rollTarget: 'stealth', targetPlayer: 'Ana' };

  it('keeps asking for visibility when no default is configured', async () => {
    const query = vi.fn(async () => ({ success: true, message: 'ok' }));
    const tools = new DiceRollTools({ foundryClient: { query } as any, logger });
    expect(await tools.handleRequestPlayerRolls(base)).toMatch(/PUBLIC/);
    expect(query).not.toHaveBeenCalled();
    expect(tools.getToolDefinitions()[0]!.inputSchema.required).toContain('isPublic');
  });

  it('uses the configured default when visibility is left out', async () => {
    const query = vi.fn(async () => ({ success: true, message: 'ok' }));
    const tools = new DiceRollTools({
      foundryClient: { query } as any,
      logger,
      defaultVisibility: 'private',
    });
    expect(tools.getToolDefinitions()[0]!.inputSchema.required).toEqual([
      'rollType',
      'rollTarget',
      'targetPlayer',
    ]);
    await tools.handleRequestPlayerRolls(base);
    expect(query).toHaveBeenCalledWith(
      'foundry-mcp-bridge.request-player-rolls',
      expect.objectContaining({ isPublic: false, userConfirmedVisibility: true })
    );
  });

  it('still lets a call override the default', async () => {
    const query = vi.fn(async () => ({ success: true, message: 'ok' }));
    const tools = new DiceRollTools({
      foundryClient: { query } as any,
      logger,
      defaultVisibility: 'private',
    });
    await tools.handleRequestPlayerRolls({
      ...base,
      isPublic: true,
      userConfirmedVisibility: true,
    });
    expect(query).toHaveBeenCalledWith(
      'foundry-mcp-bridge.request-player-rolls',
      expect.objectContaining({ isPublic: true })
    );
  });
});
