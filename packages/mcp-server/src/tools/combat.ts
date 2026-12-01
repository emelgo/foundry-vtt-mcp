import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

/**
 * Combat tools: read and run an encounter and apply damage with the system's rules.
 * The Foundry side lives in foundry-module/src/combat.ts.
 */

export const COMBAT_ACTIONS = [
  'create',
  'add',
  'remove',
  'roll-initiative',
  'start',
  'next-turn',
  'previous-turn',
  'next-round',
  'set-defeated',
  'end',
] as const;

export const GetCombatStateSchema = z.object({ combatId: z.string().min(1).optional() });

export const ManageCombatSchema = z
  .object({
    action: z.enum(COMBAT_ACTIONS),
    combatId: z.string().min(1).optional(),
    tokens: z.array(z.string().min(1)).optional(),
    who: z.enum(['all', 'npc']).optional(),
    defeated: z.boolean().optional(),
    confirm: z.boolean().optional(),
  })
  .refine(v => !['add', 'remove', 'set-defeated'].includes(v.action) || !!v.tokens?.length, {
    message: 'add, remove and set-defeated need tokens',
  })
  .refine(v => v.action !== 'end' || v.confirm === true, {
    message: 'Ending a combat deletes it: pass confirm: true',
  });

export const ApplyDamageSchema = z.object({
  targets: z.array(z.string().min(1)).min(1, 'targets is required'),
  amount: z.number().min(0),
  type: z.string().trim().min(1).optional(),
  multiplier: z.number().min(0).max(10).optional(),
});

export interface CombatToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

export class CombatTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: CombatToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'CombatTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'get-combat-state',
        description:
          'Read the current combat in turn order: round, whose turn it is, and for each ' +
          'combatant its initiative, HP (value/max/temp), AC, conditions, whether it is an NPC, ' +
          'hidden or defeated. Returns {combat: null} when there is no combat.',
        inputSchema: {
          type: 'object',
          properties: {
            combatId: {
              type: 'string',
              description: 'A specific combat (default: the active one).',
            },
          },
        },
      },
      {
        name: 'manage-combat',
        description:
          'Run a combat on the current scene. Actions: create (with tokens, or every token on ' +
          'the scene), add / remove tokens, roll-initiative (tokens, who: "npc", or everyone), ' +
          'start, next-turn, previous-turn, next-round, set-defeated (tokens, defeated: true/false) ' +
          'and end (needs confirm: true; it deletes the combat). Tokens are ids or names on the ' +
          'current scene. Returns the combat state afterwards. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: [...COMBAT_ACTIONS] },
            combatId: {
              type: 'string',
              description: 'A specific combat (default: the active one).',
            },
            tokens: {
              type: 'array',
              items: { type: 'string' },
              description: 'Token ids or names.',
            },
            who: { type: 'string', enum: ['all', 'npc'], description: 'For roll-initiative.' },
            defeated: { type: 'boolean', description: 'For set-defeated (default true).' },
            confirm: { type: 'boolean', description: 'Required true for end.' },
          },
          required: ['action'],
        },
      },
      {
        name: 'apply-damage',
        description:
          'Damage or heal tokens on the current scene. In D&D 5e, pass a damage type (e.g. ' +
          '"fire", "slashing") so resistances, immunities and vulnerabilities apply, "healing" to ' +
          'heal or "temphp" for temporary hit points; multiplier 0.5 halves it (a successful save). ' +
          'Other systems change HP directly without resistances. Returns HP before and after. ' +
          'Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            targets: {
              type: 'array',
              items: { type: 'string' },
              description: 'Token ids or names.',
            },
            amount: { type: 'number', description: 'Damage or healing amount (>= 0).' },
            type: {
              type: 'string',
              description:
                'Damage type (dnd5e key, e.g. fire, cold, slashing), "healing" or "temphp".',
            },
            multiplier: { type: 'number', description: 'e.g. 0.5 for half damage (default 1).' },
          },
          required: ['targets', 'amount'],
        },
      },
    ];
  }

  async handleGetCombatState(args: any): Promise<any> {
    return this.query('getCombatState', GetCombatStateSchema.parse(args ?? {}));
  }

  async handleManageCombat(args: any): Promise<any> {
    return this.query('manageCombat', ManageCombatSchema.parse(args ?? {}));
  }

  async handleApplyDamage(args: any): Promise<any> {
    return this.query('applyDamage', ApplyDamageSchema.parse(args ?? {}));
  }

  private async query(method: string, data: unknown): Promise<any> {
    try {
      const result = await this.foundryClient.query(`foundry-mcp-bridge.${method}`, data);
      if (result && typeof result === 'object' && (result as any).error) {
        throw new Error(String((result as any).error));
      }
      return result;
    } catch (error) {
      this.logger.error(`Combat ${method} failed`, error);
      throw new Error(
        `${method} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
