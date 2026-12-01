import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

/**
 * Inventory and calendar tools. The Foundry side lives in foundry-module/src/inventory-calendar.ts.
 */

const Coins = z
  .object({
    pp: z.number().int().min(0).optional(),
    gp: z.number().int().min(0).optional(),
    ep: z.number().int().min(0).optional(),
    sp: z.number().int().min(0).optional(),
    cp: z.number().int().min(0).optional(),
  })
  .strict();

export const TransferItemSchema = z
  .object({
    from: z.string().trim().min(1),
    to: z.string().trim().min(1),
    item: z.string().trim().min(1).optional(),
    quantity: z.number().int().min(1).optional(),
    currency: Coins.optional(),
  })
  .refine(v => v.item || v.currency, { message: 'Pass item and/or currency' });

export const ManageCalendarSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('get') }),
  z.object({
    action: z.literal('set-date'),
    date: z
      .object({
        year: z.number().int().optional(),
        month: z.number().int().min(1).optional(),
        day: z.number().int().min(1).optional(),
        hour: z.number().int().min(0).max(23).optional(),
        minute: z.number().int().min(0).max(59).optional(),
      })
      .refine(d => Object.keys(d).length > 0, { message: 'Pass at least one date field' }),
  }),
  z.object({
    action: z.literal('set-calendar'),
    calendar: z.record(z.any()).refine(c => typeof c.name === 'string' && c.name.trim(), {
      message: 'calendar needs a name',
    }),
  }),
]);

export class InventoryCalendarTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: { foundryClient: FoundryClient; logger: Logger }) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'InventoryCalendarTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'transfer-item',
        description:
          'Move a physical item (or part of a stack) and/or coins from one actor or scene token to ' +
          'another: a trade, a theft the GM has resolved, loot. Tokens of the current scene are ' +
          'matched first (an unlinked NPC token has its own inventory). The item arrives unequipped. ' +
          'This only moves things; it does not decide whether a theft succeeds. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'Source actor or token (id or name).' },
            to: { type: 'string', description: 'Target actor or token (id or name).' },
            item: { type: 'string', description: 'Item id or name in the source inventory.' },
            quantity: { type: 'number', description: 'How many of the stack (default 1).' },
            currency: {
              type: 'object',
              description: 'Coins to move, e.g. {"gp": 10, "sp": 5}.',
              properties: {
                pp: { type: 'number' },
                gp: { type: 'number' },
                ep: { type: 'number' },
                sp: { type: 'number' },
                cp: { type: 'number' },
              },
            },
          },
          required: ['from', 'to'],
        },
      },
      {
        name: 'manage-calendar',
        description:
          'World calendar. action "get": current date and calendar. "set-date": jump to a date ' +
          '(year, month 1-based, day 1-based, hour, minute; omitted fields keep their value). ' +
          '"set-calendar": load a custom calendar into Mini Calendar (wgtgm-mini-calendar must be ' +
          'active): a Foundry CalendarData object (name, years, months.values[{name, days}], ' +
          'days.values[{name}], days.hoursPerDay/minutesPerHour/secondsPerMinute, seasons) plus Mini ' +
          'Calendar extras (moons, notes). Clients must reload (F5) to see a new calendar. ' +
          'set-date and set-calendar require Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['get', 'set-date', 'set-calendar'] },
            date: {
              type: 'object',
              properties: {
                year: { type: 'number' },
                month: { type: 'number' },
                day: { type: 'number' },
                hour: { type: 'number' },
                minute: { type: 'number' },
              },
            },
            calendar: { type: 'object', description: 'Calendar definition for set-calendar.' },
          },
          required: ['action'],
        },
      },
    ];
  }

  async handleTransferItem(args: any): Promise<any> {
    return this.query('transferItem', TransferItemSchema.parse(args ?? {}));
  }

  async handleManageCalendar(args: any): Promise<any> {
    return this.query('manageCalendar', ManageCalendarSchema.parse(args ?? {}));
  }

  private async query(method: string, data: unknown): Promise<any> {
    try {
      const result = await this.foundryClient.query(`foundry-mcp-bridge.${method}`, data);
      if (result && typeof result === 'object' && result.error)
        throw new Error(String(result.error));
      return result;
    } catch (error) {
      this.logger.error(`${method} failed`, error);
      throw new Error(
        `${method} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
