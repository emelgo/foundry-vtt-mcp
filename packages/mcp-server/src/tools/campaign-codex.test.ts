import { describe, expect, it, vi } from 'vitest';
import {
  CampaignCodexTools,
  CodexShopAddItemsSchema,
  CodexCreateSchema,
} from './campaign-codex.js';

const logger: any = {
  info: vi.fn(),
  debug: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  child: () => logger,
};

describe('campaign codex tools', () => {
  it('advertises the six tools and forwards validated calls', async () => {
    const query = vi.fn(async () => ({ ok: true }));
    const tools = new CampaignCodexTools({ foundryClient: { query } as any, logger });
    expect(tools.getToolDefinitions().map(d => d.name)).toEqual([
      'codex-list',
      'codex-get',
      'codex-create',
      'codex-set-description',
      'codex-link',
      'codex-shop-add-items',
    ]);
    await tools.handleCodexLink({ from: 'A', to: 'B' });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.codexLink', { from: 'A', to: 'B' });
  });

  it('validates before reaching Foundry', () => {
    expect(() => CodexCreateSchema.parse({ type: 'castle', name: 'X' })).toThrow();
    expect(() => CodexShopAddItemsSchema.parse({ shop: 'S', items: [{ quantity: 2 }] })).toThrow(
      /uuid or name/
    );
    expect(() => CodexShopAddItemsSchema.parse({ shop: 'S', items: [] })).toThrow();
  });
});
