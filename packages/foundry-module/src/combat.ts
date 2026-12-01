import { ERROR_MESSAGES } from './constants.js';
import { permissionManager } from './permissions.js';
import { currentScene } from './data-access.js';

/**
 * Combat for an AI GM: read the encounter (order, whose turn, HP and conditions), run it
 * (create, add/remove, initiative, turns, end) and apply damage or healing with the game
 * system's rules where it has them (dnd5e: resistances, immunities, vulnerabilities and
 * temporary HP through Actor#applyDamage).
 */

export interface CombatantState {
  id: string;
  name: string;
  tokenId: string | null;
  actorId: string | null;
  initiative: number | null;
  isCurrent: boolean;
  isNPC: boolean;
  hidden: boolean;
  defeated: boolean;
  hp?: { value: number; max: number; temp: number };
  ac?: number;
  conditions?: string[];
}

export interface CombatState {
  id: string;
  sceneId: string | null;
  started: boolean;
  round: number;
  turn: number | null;
  current: string | null;
  combatants: CombatantState[];
}

export type CombatAction =
  | 'create'
  | 'add'
  | 'remove'
  | 'roll-initiative'
  | 'start'
  | 'next-turn'
  | 'previous-turn'
  | 'next-round'
  | 'set-defeated'
  | 'end';

const g = (): any => (globalThis as any).game;

function requireWrite(operation: string, data: unknown): void {
  const check = permissionManager.checkWritePermission(operation);
  if (!check.allowed) throw new Error(`${ERROR_MESSAGES.ACCESS_DENIED}: ${check.reason}`);
  permissionManager.auditPermissionCheck(operation, check, data);
}

/** HP of an actor in the common `system.attributes.hp` shape (dnd5e and many others). */
function readHp(actor: any): CombatantState['hp'] | undefined {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || typeof hp.value !== 'number') return undefined;
  return { value: hp.value, max: Number(hp.max ?? hp.value), temp: Number(hp.temp ?? 0) };
}

function readAc(actor: any): number | undefined {
  const ac = actor?.system?.attributes?.ac?.value;
  return typeof ac === 'number' ? ac : undefined;
}

function readConditions(actor: any): string[] | undefined {
  const statuses: string[] = Array.from(actor?.statuses ?? []);
  return statuses.length ? statuses.sort() : undefined;
}

/**
 * Find tokens on the current scene by id or name. A name shared by several tokens is an
 * error that lists their ids, so the caller can pick one.
 */
export function resolveSceneTokens(identifiers: string[]): any[] {
  const scene = currentScene();
  if (!scene) throw new Error('No active scene');
  const tokens: any[] = Array.from(scene.tokens?.contents ?? scene.tokens ?? []);
  return identifiers.map(identifier => {
    const byId = tokens.find(t => t.id === identifier);
    if (byId) return byId;
    let matches = tokens.filter(t => t.name === identifier);
    if (!matches.length)
      matches = tokens.filter(t => t.name?.toLowerCase() === identifier.toLowerCase());
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new Error(
        `Several tokens are named "${identifier}"; use a token id: ${matches.map(t => t.id).join(', ')}`
      );
    }
    throw new Error(`Token not found on the current scene: ${identifier}`);
  });
}

export class CombatTools {
  /** The combat to work on: by id, else the active one, else the current scene's. */
  findCombat(combatId?: string): any {
    const game = g();
    if (combatId) {
      const combat = game.combats?.get?.(combatId);
      if (!combat) throw new Error(`Combat not found: ${combatId}`);
      return combat;
    }
    const scene = currentScene();
    return (
      game.combat ??
      Array.from(game.combats?.contents ?? []).find((c: any) => c.scene?.id === scene?.id) ??
      null
    );
  }

  /** A compact view of a combat in turn order, with HP, AC and conditions where available. */
  describe(combat: any): CombatState {
    const turns: any[] = Array.from(combat.turns ?? combat.combatants?.contents ?? []);
    const current = combat.combatant ?? null;
    return {
      id: combat.id,
      sceneId: combat.scene?.id ?? null,
      started: !!combat.started,
      round: Number(combat.round ?? 0),
      turn: typeof combat.turn === 'number' ? combat.turn : null,
      current: current?.name ?? null,
      combatants: turns.map((c: any) => {
        const actor = c.actor ?? c.token?.actor;
        const hp = readHp(actor);
        const ac = readAc(actor);
        const conditions = readConditions(actor);
        return {
          id: c.id,
          name: c.name,
          tokenId: c.tokenId ?? null,
          actorId: c.actorId ?? actor?.id ?? null,
          initiative: typeof c.initiative === 'number' ? c.initiative : null,
          isCurrent: !!current && c.id === current.id,
          isNPC: !c.hasPlayerOwner,
          hidden: !!c.hidden,
          defeated: !!(c.isDefeated ?? c.defeated),
          ...(hp ? { hp } : {}),
          ...(ac !== undefined ? { ac } : {}),
          ...(conditions ? { conditions } : {}),
        };
      }),
    };
  }

  getCombatState(options: { combatId?: string } = {}): CombatState | { combat: null } {
    const combat = this.findCombat(options.combatId);
    return combat ? this.describe(combat) : { combat: null };
  }

  async manageCombat(options: {
    action: CombatAction;
    combatId?: string;
    tokens?: string[];
    who?: 'all' | 'npc';
    defeated?: boolean;
    confirm?: boolean;
  }): Promise<CombatState | { ended: string }> {
    requireWrite('manageCombat', options);
    const action = options.action;
    const game = g();

    if (action === 'create') {
      const scene = currentScene();
      if (!scene) throw new Error('No active scene');
      const tokens = options.tokens?.length
        ? resolveSceneTokens(options.tokens)
        : Array.from(scene.tokens?.contents ?? scene.tokens ?? []);
      if (!tokens.length) throw new Error('The scene has no tokens to add to the combat');
      const CombatClass: any =
        (globalThis as any).Combat ?? (globalThis as any).CONFIG?.Combat?.documentClass;
      const [combat] = await CombatClass.createDocuments([{ scene: scene.id, active: true }]);
      await combat.createEmbeddedDocuments(
        'Combatant',
        tokens.map((t: any) => ({
          tokenId: t.id,
          sceneId: scene.id,
          actorId: t.actorId,
          hidden: !!t.hidden,
        }))
      );
      return this.describe(combat);
    }

    const combat = this.findCombat(options.combatId);
    if (!combat) throw new Error('No combat in progress; create one first');

    switch (action) {
      case 'add': {
        if (!options.tokens?.length) throw new Error('add needs tokens');
        const existing = new Set(
          Array.from(combat.combatants?.contents ?? []).map((c: any) => c.tokenId)
        );
        const tokens = resolveSceneTokens(options.tokens).filter(t => !existing.has(t.id));
        if (tokens.length) {
          await combat.createEmbeddedDocuments(
            'Combatant',
            tokens.map((t: any) => ({
              tokenId: t.id,
              sceneId: t.parent?.id,
              actorId: t.actorId,
              hidden: !!t.hidden,
            }))
          );
        }
        break;
      }
      case 'remove': {
        if (!options.tokens?.length) throw new Error('remove needs tokens');
        const ids = this.combatantIds(combat, options.tokens);
        await combat.deleteEmbeddedDocuments('Combatant', ids);
        break;
      }
      case 'roll-initiative': {
        if (options.tokens?.length)
          await combat.rollInitiative(this.combatantIds(combat, options.tokens));
        else if (options.who === 'npc') await combat.rollNPC();
        else await combat.rollAll();
        break;
      }
      case 'start':
        if (!combat.started) await combat.startCombat();
        break;
      case 'next-turn':
        await combat.nextTurn();
        break;
      case 'previous-turn':
        await combat.previousTurn();
        break;
      case 'next-round':
        await combat.nextRound();
        break;
      case 'set-defeated': {
        if (!options.tokens?.length) throw new Error('set-defeated needs tokens');
        const ids = this.combatantIds(combat, options.tokens);
        await combat.updateEmbeddedDocuments(
          'Combatant',
          ids.map(id => ({ _id: id, defeated: options.defeated !== false }))
        );
        break;
      }
      case 'end': {
        if (options.confirm !== true) {
          throw new Error('Ending a combat deletes it; pass confirm: true to end it');
        }
        const id = combat.id;
        await combat.delete();
        return { ended: id };
      }
      default:
        throw new Error(`Unknown combat action: ${action as string}`);
    }
    return this.describe(game.combats?.get?.(combat.id) ?? combat);
  }

  /** Combatant ids for tokens given by id or name (or combatant ids). */
  private combatantIds(combat: any, identifiers: string[]): string[] {
    const combatants: any[] = Array.from(combat.combatants?.contents ?? []);
    return identifiers.map(identifier => {
      const direct = combatants.find(c => c.id === identifier || c.tokenId === identifier);
      if (direct) return direct.id;
      const [token] = resolveSceneTokens([identifier]);
      const byToken = combatants.find(c => c.tokenId === token.id);
      if (!byToken) throw new Error(`"${identifier}" is not in this combat`);
      return byToken.id;
    });
  }

  /**
   * Damage or heal tokens. dnd5e goes through Actor#applyDamage with a damage type, so
   * resistances, immunities, vulnerabilities and temporary HP apply; other systems with
   * `system.attributes.hp` get the plain change (no resistances).
   */
  async applyDamage(options: {
    targets: string[];
    amount: number;
    type?: string;
    multiplier?: number;
  }): Promise<{
    results: Array<{
      target: string;
      tokenId: string;
      before: { value: number; temp: number };
      after: { value: number; temp: number; max: number };
      change: number;
      rules: 'dnd5e' | 'plain';
    }>;
  }> {
    requireWrite('applyDamage', options);
    const amount = Number(options.amount);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('amount must be a number >= 0');
    if (!options.targets?.length) throw new Error('targets is required');
    const multiplier = options.multiplier ?? 1;
    if (!Number.isFinite(multiplier) || multiplier < 0) throw new Error('multiplier must be >= 0');
    const healing = options.type === 'healing' || options.type === 'temphp';
    const isDnd5e = g().system?.id === 'dnd5e';

    const results = [];
    for (const token of resolveSceneTokens(options.targets)) {
      const actor = token.actor;
      const hp = readHp(actor);
      if (!actor || !hp) throw new Error(`"${token.name}" has no hit points to change`);
      const before = { value: hp.value, temp: hp.temp };

      let rules: 'dnd5e' | 'plain';
      if (isDnd5e && typeof actor.applyDamage === 'function') {
        rules = 'dnd5e';
        const damages = options.type ? [{ value: amount, type: options.type }] : amount;
        await actor.applyDamage(damages, { multiplier });
      } else {
        rules = 'plain';
        if (options.type === 'temphp')
          throw new Error('Temporary HP needs a system with rules for it');
        const delta = Math.floor(amount * multiplier) * (healing ? 1 : -1);
        const value = Math.max(0, Math.min(hp.max, hp.value + delta));
        await actor.update({ 'system.attributes.hp.value': value });
      }

      const now = readHp(actor) ?? hp;
      results.push({
        target: token.name,
        tokenId: token.id,
        before,
        after: { value: now.value, temp: now.temp, max: now.max },
        change: now.value + now.temp - (before.value + before.temp),
        rules,
      });
    }
    return { results };
  }
}
