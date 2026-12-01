import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

/**
 * Campaign Codex tools (needs the "campaign-codex" module in the world): create and read
 * worldbuilding sheets, link them and stock shops. The Foundry side lives in
 * foundry-module/src/campaign-codex.ts.
 */

export const CODEX_TYPES = ['npc', 'location', 'shop', 'region', 'group', 'quest'] as const;

export const CodexListSchema = z.object({
  type: z.enum(CODEX_TYPES).optional(),
  search: z.string().optional(),
});
export const CodexGetSchema = z.object({ sheet: z.string().trim().min(1) });
export const CodexCreateSchema = z.object({
  type: z.enum(CODEX_TYPES),
  name: z.string().trim().min(1),
  description: z.string().optional(),
  format: z.enum(['html', 'markdown']).optional(),
  actor: z.string().trim().min(1).optional(),
  playersCanSee: z.boolean().optional(),
});
export const CodexSetDescriptionSchema = z.object({
  sheet: z.string().trim().min(1),
  description: z.string(),
  format: z.enum(['html', 'markdown']).optional(),
});
export const CodexLinkSchema = z.object({
  from: z.string().trim().min(1),
  to: z.string().trim().min(1),
});
export const CodexShopAddItemsSchema = z.object({
  shop: z.string().trim().min(1),
  items: z
    .array(
      z
        .object({
          uuid: z.string().trim().min(1).optional(),
          name: z.string().trim().min(1).optional(),
          quantity: z.number().int().min(1).optional(),
        })
        .refine(i => !!i.uuid || !!i.name, { message: 'each item needs uuid or name' })
    )
    .min(1),
  markup: z.number().min(0).max(100).optional(),
});

export interface CampaignCodexToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

const sheetRef = 'Sheet uuid or exact name.';

export class CampaignCodexTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: CampaignCodexToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'CampaignCodexTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'codex-list',
        description:
          'List Campaign Codex sheets (worldbuilding: npc, location, shop, region, group, quest), ' +
          'optionally of one type or matching a name. Needs the Campaign Codex module.',
        inputSchema: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: [...CODEX_TYPES] },
            search: { type: 'string', description: 'Filter by name.' },
          },
        },
      },
      {
        name: 'codex-get',
        description:
          'Read a Campaign Codex sheet: its description as text, its links (NPCs, locations, ' +
          'shops, regions, groups, linked actor…) by name, and for shops the inventory and markup.',
        inputSchema: {
          type: 'object',
          properties: { sheet: { type: 'string', description: sheetRef } },
          required: ['sheet'],
        },
      },
      {
        name: 'codex-create',
        description:
          'Create a Campaign Codex sheet: npc, location, shop, region, group or quest, with an ' +
          'optional description (HTML or Markdown). For an npc, actor links an existing actor. ' +
          'Hidden from players unless playersCanSee is true. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: [...CODEX_TYPES] },
            name: { type: 'string' },
            description: { type: 'string', description: 'Description text (HTML or Markdown).' },
            format: { type: 'string', enum: ['html', 'markdown'], description: 'Default html.' },
            actor: { type: 'string', description: 'For npc: actor name or id to link.' },
            playersCanSee: { type: 'boolean', description: 'Give all players observer access.' },
          },
          required: ['type', 'name'],
        },
      },
      {
        name: 'codex-set-description',
        description:
          'Replace the description of a Campaign Codex sheet (HTML or Markdown). Requires Allow ' +
          'Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            sheet: { type: 'string', description: sheetRef },
            description: { type: 'string' },
            format: { type: 'string', enum: ['html', 'markdown'] },
          },
          required: ['sheet', 'description'],
        },
      },
      {
        name: 'codex-link',
        description:
          'Link two Campaign Codex sheets both ways, as dragging one onto the other does: ' +
          'location↔npc, region↔npc, location↔shop, region↔shop, shop↔npc, npc↔npc (associates), ' +
          'region↔location, region↔region (parent/child, first is parent); with a group, the other ' +
          'sheet becomes a member. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            from: { type: 'string', description: sheetRef },
            to: { type: 'string', description: sheetRef },
          },
          required: ['from', 'to'],
        },
      },
      {
        name: 'codex-shop-add-items',
        description:
          'Stock a Campaign Codex shop: items by uuid (e.g. Compendium.dnd5e.items.Item.<id> from ' +
          'search-compendium) or world item name, with quantities; optional price markup (1 = ' +
          'list price). Players buy from the shop sheet. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            shop: { type: 'string', description: 'Shop sheet uuid or exact name.' },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  uuid: { type: 'string' },
                  name: { type: 'string' },
                  quantity: { type: 'number' },
                },
              },
            },
            markup: { type: 'number', description: 'Price multiplier, e.g. 1.2 for +20%.' },
          },
          required: ['shop', 'items'],
        },
      },
    ];
  }

  handleCodexList(args: any) {
    return this.query('codexList', CodexListSchema.parse(args ?? {}));
  }
  handleCodexGet(args: any) {
    return this.query('codexGet', CodexGetSchema.parse(args ?? {}));
  }
  handleCodexCreate(args: any) {
    return this.query('codexCreate', CodexCreateSchema.parse(args ?? {}));
  }
  handleCodexSetDescription(args: any) {
    return this.query('codexSetDescription', CodexSetDescriptionSchema.parse(args ?? {}));
  }
  handleCodexLink(args: any) {
    return this.query('codexLink', CodexLinkSchema.parse(args ?? {}));
  }
  handleCodexShopAddItems(args: any) {
    return this.query('codexShopAddItems', CodexShopAddItemsSchema.parse(args ?? {}));
  }

  private async query(method: string, data: unknown): Promise<any> {
    try {
      const result = await this.foundryClient.query(`foundry-mcp-bridge.${method}`, data);
      if (result && typeof result === 'object' && (result as any).error) {
        throw new Error(String((result as any).error));
      }
      return result;
    } catch (error) {
      this.logger.error(`Campaign Codex ${method} failed`, error);
      throw new Error(
        `${method} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
