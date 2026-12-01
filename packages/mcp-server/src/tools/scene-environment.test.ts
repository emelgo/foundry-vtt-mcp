import { describe, expect, it, vi } from 'vitest';
import {
  SceneEnvironmentTools,
  SetSceneLightingSchema,
  AdvanceTimeSchema,
  ManageDoorsSchema,
} from './scene-environment.js';

const logger: any = {
  info: vi.fn(),
  debug: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  child: () => logger,
};

describe('scene environment tools', () => {
  it('advertises the five tools and forwards calls', async () => {
    const query = vi.fn(async () => ({ ok: true }));
    const tools = new SceneEnvironmentTools({ foundryClient: { query } as any, logger });
    expect(tools.getToolDefinitions().map(d => d.name)).toEqual([
      'get-scene-environment',
      'set-scene-lighting',
      'manage-doors',
      'advance-time',
      'draw-roll-table',
    ]);
    await tools.handleManageDoors({ doors: 'all', state: 'locked' });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.manageDoors', {
      doors: 'all',
      state: 'locked',
    });
    await tools.handleAdvanceTime({ hours: 1 });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.advanceTime', { hours: 1 });
  });

  it('validates before reaching Foundry', () => {
    expect(() => SetSceneLightingSchema.parse({})).toThrow();
    expect(() => SetSceneLightingSchema.parse({ lights: 'all' })).toThrow(/on/);
    expect(SetSceneLightingSchema.parse({ darkness: 1 })).toEqual({ darkness: 1 });
    expect(() => AdvanceTimeSchema.parse({ minutes: 0 })).toThrow();
    expect(() => ManageDoorsSchema.parse({ doors: [], state: 'open' })).toThrow();
  });
});
