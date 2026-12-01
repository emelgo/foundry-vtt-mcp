import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

/**
 * Scene and ambience tools: darkness and lights, doors, the world clock and roll tables.
 * The Foundry side lives in foundry-module/src/scene-environment.ts.
 */

export const SetSceneLightingSchema = z
  .object({
    darkness: z.number().min(0).max(1).optional(),
    globalLight: z.boolean().optional(),
    lights: z.union([z.literal('all'), z.array(z.string().min(1)).min(1)]).optional(),
    tag: z.string().trim().min(1).optional(),
    on: z.boolean().optional(),
  })
  .refine(v => v.darkness !== undefined || v.globalLight !== undefined || v.lights || v.tag, {
    message: 'Pass darkness, globalLight, lights or tag',
  })
  .refine(v => (!v.lights && !v.tag) || typeof v.on === 'boolean', {
    message: 'on (true/false) is required to switch lights',
  });

export const ManageDoorsSchema = z.object({
  doors: z.union([z.literal('all'), z.array(z.string().min(1)).min(1)]),
  state: z.enum(['open', 'closed', 'locked']),
});

export const AdvanceTimeSchema = z
  .object({
    seconds: z.number().min(0).optional(),
    minutes: z.number().min(0).optional(),
    hours: z.number().min(0).optional(),
    days: z.number().min(0).optional(),
  })
  .refine(v => (v.seconds ?? 0) + (v.minutes ?? 0) + (v.hours ?? 0) + (v.days ?? 0) > 0, {
    message: 'Pass a positive amount of time',
  });

export const DrawRollTableSchema = z.object({
  table: z.string().trim().min(1, 'table (name or id) is required'),
  visibility: z.enum(['public', 'gm', 'blind', 'self']).optional(),
});

export interface SceneEnvironmentToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

export class SceneEnvironmentTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: SceneEnvironmentToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'SceneEnvironmentTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'get-scene-environment',
        description:
          "Read the current scene's ambience: darkness (0-1), global light, its lights (id, " +
          'position, on/off, radius, Tagger tags) and doors (id, open/closed/locked, secret, ' +
          'position), plus the world time and calendar date. Use the ids with set-scene-lighting ' +
          'and manage-doors.',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'set-scene-lighting',
        description:
          "Change the current scene's lighting: darkness (0 = day, 1 = night), global light on " +
          'or off, and switch lights on or off (on: true/false) by id, "all", or a Tagger tag. ' +
          'Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            darkness: { type: 'number', description: 'Scene darkness from 0 to 1.' },
            globalLight: {
              type: 'boolean',
              description: 'Turn the global illumination on or off.',
            },
            lights: {
              description: 'Light ids, or "all".',
              anyOf: [
                { type: 'string', enum: ['all'] },
                { type: 'array', items: { type: 'string' } },
              ],
            },
            tag: { type: 'string', description: 'Switch the lights with this Tagger tag.' },
            on: {
              type: 'boolean',
              description: 'true to switch the lights on, false to switch them off.',
            },
          },
        },
      },
      {
        name: 'manage-doors',
        description:
          'Open, close or lock doors on the current scene, by id (see get-scene-environment) or ' +
          '"all". Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            doors: {
              description: 'Door (wall) ids, or "all".',
              anyOf: [
                { type: 'string', enum: ['all'] },
                { type: 'array', items: { type: 'string' } },
              ],
            },
            state: { type: 'string', enum: ['open', 'closed', 'locked'] },
          },
          required: ['doors', 'state'],
        },
      },
      {
        name: 'advance-time',
        description:
          'Move the world clock forward (calendar and time modules follow it). Combine seconds, ' +
          'minutes, hours and days; at most a year. Returns the time before and after. Requires ' +
          'Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            seconds: { type: 'number' },
            minutes: { type: 'number' },
            hours: { type: 'number' },
            days: { type: 'number' },
          },
        },
      },
      {
        name: 'draw-roll-table',
        description:
          'Draw from a roll table (name or id) and post the result to the chat: public (default), ' +
          'gm, blind or self. Returns the roll and the result text. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            table: { type: 'string', description: 'Roll table name or id.' },
            visibility: { type: 'string', enum: ['public', 'gm', 'blind', 'self'] },
          },
          required: ['table'],
        },
      },
    ];
  }

  async handleGetSceneEnvironment(): Promise<any> {
    return this.query('getSceneEnvironment', {});
  }

  async handleSetSceneLighting(args: any): Promise<any> {
    return this.query('setSceneLighting', SetSceneLightingSchema.parse(args ?? {}));
  }

  async handleManageDoors(args: any): Promise<any> {
    return this.query('manageDoors', ManageDoorsSchema.parse(args ?? {}));
  }

  async handleAdvanceTime(args: any): Promise<any> {
    return this.query('advanceTime', AdvanceTimeSchema.parse(args ?? {}));
  }

  async handleDrawRollTable(args: any): Promise<any> {
    return this.query('drawRollTable', DrawRollTableSchema.parse(args ?? {}));
  }

  private async query(method: string, data: unknown): Promise<any> {
    try {
      const result = await this.foundryClient.query(`foundry-mcp-bridge.${method}`, data);
      if (result && typeof result === 'object' && (result as any).error) {
        throw new Error(String((result as any).error));
      }
      return result;
    } catch (error) {
      this.logger.error(`Scene ${method} failed`, error);
      throw new Error(
        `${method} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
