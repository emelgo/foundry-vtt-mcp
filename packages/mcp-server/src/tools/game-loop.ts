import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

/**
 * Game-loop tools: what an AI GM needs to run a session, not just prepare it. Read the chat
 * and roll results, wait for the table to act, roll as the GM, show things to players, and
 * run the world's macros. The Foundry side lives in foundry-module/src/game-loop.ts.
 */

export interface GameLoopToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
  /** The server's per-query timeout (FOUNDRY_QUERY_TIMEOUT), used to cap waits. */
  queryTimeoutMs: number;
}

export const EVENT_TYPES = [
  'chat',
  'combat-start',
  'combat-turn',
  'combat-end',
  'token-move',
  'user-connection',
] as const;

export const GetChatLogSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  sinceId: z.string().min(1).optional(),
});

export const WaitForEventsSchema = z.object({
  afterSeq: z.number().int().min(0).optional(),
  waitSeconds: z.number().min(0).max(60).optional(),
  types: z.array(z.enum(EVENT_TYPES)).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export const RollDiceSchema = z.object({
  formula: z.string().trim().min(1, 'formula is required'),
  flavor: z.string().optional(),
  visibility: z.enum(['public', 'gm', 'blind', 'self']).optional(),
  alias: z.string().trim().min(1).optional(),
});

export const ShowToPlayersSchema = z
  .object({
    image: z.string().trim().min(1).optional(),
    title: z.string().optional(),
    journal: z.string().trim().min(1).optional(),
    page: z.string().trim().min(1).optional(),
    users: z.array(z.string().min(1)).optional(),
    force: z.boolean().optional(),
  })
  .refine(v => !!v.image !== !!v.journal, { message: 'Pass exactly one of image or journal' })
  .refine(v => !v.page || !!v.journal, { message: 'page needs journal' });

export const ListMacrosSchema = z.object({ search: z.string().optional() });

export const RunMacroSchema = z.object({
  macro: z.string().trim().min(1, 'macro id is required (see list-macros)'),
  args: z.record(z.string(), z.any()).optional(),
});

/** Margin kept between a wait and the query timeout, for the round trip. */
const WAIT_MARGIN_MS = 2000;

/** Longest wait that still answers before the query times out. */
export function capWaitMs(requestedSeconds: number | undefined, queryTimeoutMs: number): number {
  const requested = Math.max(0, (requestedSeconds ?? 8) * 1000);
  const ceiling = Math.max(0, queryTimeoutMs - WAIT_MARGIN_MS);
  return Math.min(requested, ceiling);
}

export class GameLoopTools {
  private foundryClient: FoundryClient;
  private logger: Logger;
  private queryTimeoutMs: number;

  constructor({ foundryClient, logger, queryTimeoutMs }: GameLoopToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'GameLoopTools' });
    this.queryTimeoutMs = queryTimeoutMs;
  }

  getToolDefinitions() {
    return [
      {
        name: 'get-chat-log',
        description:
          'Read the recent chat log as plain text, oldest first: who spoke, what was said, ' +
          'whispers, and dice rolls with formula, total and each die. Use sinceId (the lastId ' +
          'of a previous call) to read only newer messages.',
        inputSchema: {
          type: 'object',
          properties: {
            limit: { type: 'number', description: 'Messages to return (1-100, default 20).' },
            sinceId: {
              type: 'string',
              description: 'Return only messages after this message id.',
            },
          },
        },
      },
      {
        name: 'wait-for-events',
        description:
          'Wait for something to happen at the table and return it: chat messages and rolls, ' +
          'combat start/turn/end, a player moving a token, a player connecting. Call it first ' +
          'without afterSeq to get the latest events and lastSeq, then pass that lastSeq to ' +
          'wait for newer ones. Returns as soon as a matching event happens, or empty after ' +
          'waitSeconds (capped below the server query timeout). missed: true means events ' +
          'were dropped from the buffer since afterSeq.',
        inputSchema: {
          type: 'object',
          properties: {
            afterSeq: { type: 'number', description: 'lastSeq from the previous call.' },
            waitSeconds: {
              type: 'number',
              description: 'How long to wait for a new event (default 8, max 60).',
            },
            types: {
              type: 'array',
              items: { type: 'string', enum: [...EVENT_TYPES] },
              description: 'Only these event types (default: all).',
            },
            limit: { type: 'number', description: 'Events to return (1-200, default 50).' },
          },
        },
      },
      {
        name: 'roll-dice',
        description:
          'Roll dice as the GM with a Foundry formula (e.g. "1d20+5", "4d6kh3", "2d8+1d6") ' +
          'and post it to the chat. visibility: public (default), gm (only GMs see it), ' +
          'blind (not even the roller sees it) or self. Returns the total and each die. ' +
          'Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            formula: { type: 'string', description: 'Dice formula.' },
            flavor: {
              type: 'string',
              description: 'Text shown with the roll (e.g. "Perception").',
            },
            visibility: { type: 'string', enum: ['public', 'gm', 'blind', 'self'] },
            alias: { type: 'string', description: 'Speaker name to show (default: the GM user).' },
          },
          required: ['formula'],
        },
      },
      {
        name: 'show-to-players',
        description:
          'Show an image, a journal or one journal page to players, opening it on their screen. ' +
          'Pass image (a path or URL) or journal (name or id, with optional page). users limits ' +
          'it to those players (names or ids); force shows a journal even to players without ' +
          'permission to see it. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            image: { type: 'string', description: 'Image path or URL.' },
            title: { type: 'string', description: 'Title for a shown image.' },
            journal: { type: 'string', description: 'Journal name or id.' },
            page: { type: 'string', description: 'Page name or id within the journal.' },
            users: {
              type: 'array',
              items: { type: 'string' },
              description: 'Players to show it to.',
            },
            force: { type: 'boolean', description: 'Show a journal regardless of permissions.' },
          },
        },
      },
      {
        name: 'list-macros',
        description:
          'List world macros: id, name, type, folder, author, and runnable (only macros created ' +
          'by a GM can be run). search matches the name or the id.',
        inputSchema: {
          type: 'object',
          properties: {
            search: { type: 'string', description: 'Filter by name, or an exact id.' },
          },
        },
      },
      {
        name: 'run-macro',
        description:
          'Run an existing world macro by its id (from list-macros). Only macros created by a GM ' +
          'can run, and never code sent by the caller. Script macros receive args as variables ' +
          '(scope) and as `args`. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            macro: {
              type: 'string',
              description: 'Macro id (or Macro.<id> uuid) from list-macros.',
            },
            args: { type: 'object', description: 'Arguments passed to a script macro.' },
          },
          required: ['macro'],
        },
      },
    ];
  }

  async handleGetChatLog(args: any): Promise<any> {
    const request = GetChatLogSchema.parse(args ?? {});
    return this.query('getChatLog', request);
  }

  async handleWaitForEvents(args: any): Promise<any> {
    const request = WaitForEventsSchema.parse(args ?? {});
    const waitMs =
      request.afterSeq === undefined ? 0 : capWaitMs(request.waitSeconds, this.queryTimeoutMs);
    const rest: Record<string, unknown> = { ...request };
    delete rest.waitSeconds;
    return this.query('getEvents', { ...rest, waitMs });
  }

  async handleRollDice(args: any): Promise<any> {
    return this.query('rollDice', RollDiceSchema.parse(args ?? {}));
  }

  async handleShowToPlayers(args: any): Promise<any> {
    return this.query('showToPlayers', ShowToPlayersSchema.parse(args ?? {}));
  }

  async handleListMacros(args: any): Promise<any> {
    const macros = await this.query('listMacros', ListMacrosSchema.parse(args ?? {}));
    return { macros, total: Array.isArray(macros) ? macros.length : 0 };
  }

  async handleRunMacro(args: any): Promise<any> {
    return this.query('runMacro', RunMacroSchema.parse(args ?? {}));
  }

  private async query(method: string, data: unknown): Promise<any> {
    try {
      const result = await this.foundryClient.query(`foundry-mcp-bridge.${method}`, data);
      if (result && typeof result === 'object' && result.error) {
        throw new Error(String(result.error));
      }
      return result;
    } catch (error) {
      this.logger.error(`Game loop ${method} failed`, error);
      throw new Error(
        `${method} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
