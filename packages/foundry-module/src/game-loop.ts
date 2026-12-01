import { ERROR_MESSAGES } from './constants.js';
import { permissionManager } from './permissions.js';

/**
 * The game loop: what an AI GM needs to run a session rather than just prepare one.
 * Read the chat (including roll results), wait for things to happen at the table, roll dice
 * as the GM, show images and journals to players, and run the world's macros.
 *
 * Events are buffered on the GM client that runs the bridge. The MCP protocol is request
 * driven, so the AI polls with wait-for-events: the query returns as soon as something new
 * happens, or after the requested wait.
 */

export type GameEventType =
  | 'chat'
  | 'combat-start'
  | 'combat-turn'
  | 'combat-end'
  | 'token-move'
  | 'user-connection';

export interface GameEvent {
  seq: number;
  type: GameEventType;
  time: string;
  data: Record<string, any>;
}

export interface MessageSummary {
  id: string;
  time: string | null;
  author: string | null;
  speaker: string | null;
  actorId: string | null;
  content: string;
  flavor?: string;
  whisperTo?: string[];
  blind?: boolean;
  rolls?: Array<{
    formula: string;
    total: number | null;
    dice: Array<{ faces: number; results: number[] }>;
  }>;
  rollType?: string;
}

/** Events kept in memory; older ones are dropped (the caller sees bufferStart move on). */
export const EVENT_BUFFER_SIZE = 500;
/** Longest wait-for-events wait the module accepts. */
export const MAX_EVENT_WAIT_MS = 60_000;
/** Characters of message text returned per message. */
const MAX_TEXT = 1500;

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&nbsp;': ' ',
};

/** Plain text from chat HTML: tags removed, block ends as line breaks, entities decoded. */
export function htmlToText(html: unknown, max = MAX_TEXT): string {
  if (typeof html !== 'string' || !html) return '';
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, m => HTML_ENTITIES[m] ?? m)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** A compact, JSON-safe view of a ChatMessage, with roll results. */
export function summarizeMessage(message: any): MessageSummary {
  const users: any = (globalThis as any).game?.users;
  const nameOf = (id: string) => users?.get?.(id)?.name ?? id;
  const author = message.author?.name ?? message.user?.name ?? null;
  const rolls = Array.from(message.rolls ?? []).map((roll: any) => ({
    formula: String(roll.formula ?? ''),
    total: typeof roll.total === 'number' ? roll.total : null,
    dice: Array.from(roll.dice ?? []).map((die: any) => ({
      faces: Number(die.faces),
      results: Array.from(die.results ?? [])
        .filter((r: any) => r.active !== false && !r.discarded)
        .map((r: any) => Number(r.result)),
    })),
  }));
  const dnd5e = message.flags?.dnd5e ?? message.flags?.['dnd5e'];
  const rollType = dnd5e?.roll?.type ?? dnd5e?.messageType ?? undefined;
  const whisper: string[] = Array.from(message.whisper ?? []);
  const timestamp = Number(message.timestamp);

  return {
    id: message.id,
    time: Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp).toISOString() : null,
    author,
    speaker: message.speaker?.alias ?? null,
    actorId: message.speaker?.actor ?? null,
    content: htmlToText(message.content),
    ...(message.flavor ? { flavor: htmlToText(message.flavor, 300) } : {}),
    ...(whisper.length ? { whisperTo: whisper.map(nameOf) } : {}),
    ...(message.blind ? { blind: true } : {}),
    ...(rolls.length ? { rolls } : {}),
    ...(rollType ? { rollType: String(rollType) } : {}),
  };
}

type Waiter = { types: Set<string> | null; resolve: () => void };

export class GameLoop {
  private events: GameEvent[] = [];
  private seq = 0;
  private waiters: Waiter[] = [];
  private hooksRegistered = false;

  /** Start buffering table events (GM client only; safe to call more than once). */
  start(): void {
    const g: any = (globalThis as any).game;
    if (this.hooksRegistered || !g?.user?.isGM) return;
    this.hooksRegistered = true;
    const H: any = (globalThis as any).Hooks;

    H.on('createChatMessage', (message: any) => {
      this.push('chat', summarizeMessage(message) as any);
    });
    H.on('combatStart', (combat: any) => {
      this.push('combat-start', { combatId: combat?.id, round: combat?.round ?? 1 });
    });
    H.on('updateCombat', (combat: any, changes: any) => {
      if (!changes || (!('turn' in changes) && !('round' in changes))) return;
      const c = combat?.combatant;
      this.push('combat-turn', {
        combatId: combat?.id,
        round: combat?.round,
        turn: combat?.turn,
        combatant: c?.name ?? null,
        actorId: c?.actorId ?? c?.actor?.id ?? null,
        tokenId: c?.tokenId ?? null,
        isNPC: c ? !c.hasPlayerOwner : null,
      });
    });
    H.on('deleteCombat', (combat: any) => {
      this.push('combat-end', { combatId: combat?.id });
    });
    H.on('updateToken', (token: any, changes: any, _options: any, userId: string) => {
      if (!changes || (!('x' in changes) && !('y' in changes))) return;
      // Moves by this client (the bridge itself) are not news to the caller.
      if (userId === g.user?.id) return;
      this.push('token-move', {
        tokenId: token?.id,
        name: token?.name,
        x: token?.x,
        y: token?.y,
        sceneId: token?.parent?.id ?? null,
        by: g.users?.get?.(userId)?.name ?? userId,
      });
    });
    H.on('userConnected', (user: any, connected: boolean) => {
      this.push('user-connection', { user: user?.name, connected: !!connected });
    });
  }

  /** Record an event and wake any waiter interested in its type. */
  push(type: GameEventType, data: Record<string, any>): GameEvent {
    const event: GameEvent = { seq: ++this.seq, type, time: new Date().toISOString(), data };
    this.events.push(event);
    if (this.events.length > EVENT_BUFFER_SIZE)
      this.events.splice(0, this.events.length - EVENT_BUFFER_SIZE);
    const still: Waiter[] = [];
    for (const w of this.waiters) {
      if (!w.types || w.types.has(type)) w.resolve();
      else still.push(w);
    }
    this.waiters = still;
    return event;
  }

  /**
   * Events after afterSeq, waiting up to waitMs for the first one if there are none yet.
   * Without afterSeq, returns the latest events at once (and lastSeq to poll from).
   */
  async getEvents(
    options: {
      afterSeq?: number;
      waitMs?: number;
      types?: string[];
      limit?: number;
    } = {}
  ): Promise<{
    events: GameEvent[];
    lastSeq: number;
    bufferStart: number;
    waitedMs: number;
    missed: boolean;
  }> {
    const types = options.types?.length ? new Set(options.types) : null;
    const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 50)), 200);
    const select = (after: number) =>
      this.events.filter(e => e.seq > after && (!types || types.has(e.type))).slice(0, limit);
    const bufferStart = this.events[0]?.seq ?? this.seq + 1;

    if (options.afterSeq === undefined || options.afterSeq === null) {
      const recent = this.events.filter(e => !types || types.has(e.type)).slice(-limit);
      return { events: recent, lastSeq: this.seq, bufferStart, waitedMs: 0, missed: false };
    }

    const after = Number(options.afterSeq);
    const missed = after + 1 < bufferStart && this.seq >= bufferStart;
    let found = select(after);
    let waitedMs = 0;
    const waitMs = Math.min(Math.max(0, Math.floor(options.waitMs ?? 0)), MAX_EVENT_WAIT_MS);
    if (!found.length && waitMs > 0) {
      const started = Date.now();
      await new Promise<void>(resolve => {
        const waiter: Waiter = { types, resolve: () => resolve() };
        this.waiters.push(waiter);
        setTimeout(() => {
          this.waiters = this.waiters.filter(w => w !== waiter);
          resolve();
        }, waitMs);
      });
      waitedMs = Date.now() - started;
      found = select(after);
    }
    const last = found.length ? found[found.length - 1].seq : this.seq;
    return {
      events: found,
      lastSeq: Math.max(last, after),
      bufferStart: this.events[0]?.seq ?? this.seq + 1,
      waitedMs,
      missed,
    };
  }

  /** Recent chat messages, oldest first; with sinceId, only the ones after that message. */
  getChatLog(options: { limit?: number; sinceId?: string } = {}): {
    messages: MessageSummary[];
    total: number;
    lastId: string | null;
  } {
    const g: any = (globalThis as any).game;
    const all: any[] = Array.from(g?.messages?.contents ?? g?.messages ?? []);
    let list = all;
    if (options.sinceId) {
      const index = all.findIndex(m => m.id === options.sinceId);
      if (index === -1) throw new Error(`Chat message not found: ${options.sinceId}`);
      list = all.slice(index + 1);
    }
    const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 20)), 100);
    const messages = list.slice(-limit).map(summarizeMessage);
    return { messages, total: all.length, lastId: all.length ? all[all.length - 1].id : null };
  }

  /** Roll a formula as the GM and post it to the chat with the requested visibility. */
  async rollDice(options: {
    formula: string;
    flavor?: string;
    visibility?: 'public' | 'gm' | 'blind' | 'self';
    alias?: string;
  }): Promise<{
    formula: string;
    total: number;
    dice: Array<{ faces: number; results: number[] }>;
    visibility: string;
    messageId: string | null;
  }> {
    requireWrite('createChatMessage', options);
    const RollClass: any = (globalThis as any).Roll;
    const formula = typeof options.formula === 'string' ? options.formula.trim() : '';
    if (!formula) throw new Error('formula is required');
    if (typeof RollClass?.validate === 'function' && !RollClass.validate(formula)) {
      throw new Error(`Invalid dice formula: ${formula}`);
    }
    const visibility = options.visibility ?? 'public';
    if (!['public', 'gm', 'blind', 'self'].includes(visibility)) {
      throw new Error(`Unknown visibility: ${visibility}`);
    }

    const roll = await new RollClass(formula).evaluate();
    const speaker = options.alias
      ? { scene: null, actor: null, token: null, alias: options.alias }
      : (globalThis as any).ChatMessage?.getSpeaker?.({ user: (globalThis as any).game.user });
    const messageData: Record<string, any> = { speaker };
    if (options.flavor) messageData.flavor = options.flavor;

    // v14 takes a message mode; v13 still used roll modes.
    const hasMessageModes = !!(globalThis as any).CONFIG?.ChatMessage?.modes;
    const legacy: Record<string, string> = {
      public: 'publicroll',
      gm: 'gmroll',
      blind: 'blindroll',
      self: 'selfroll',
    };
    const message = await roll.toMessage(
      messageData,
      hasMessageModes ? { messageMode: visibility } : { rollMode: legacy[visibility] }
    );

    return {
      formula: roll.formula,
      total: roll.total,
      dice: Array.from(roll.dice ?? []).map((d: any) => ({
        faces: Number(d.faces),
        results: Array.from(d.results ?? [])
          .filter((r: any) => r.active !== false && !r.discarded)
          .map((r: any) => Number(r.result)),
      })),
      visibility,
      messageId: message?.id ?? null,
    };
  }

  /**
   * Show an image, a journal or one journal page to players. With users, only to those
   * players; for journals, force shows it even to players without permission to see it.
   */
  async showToPlayers(options: {
    image?: string;
    title?: string;
    journal?: string;
    page?: string;
    users?: string[];
    force?: boolean;
  }): Promise<{ shown: string; to: string[] | 'all'; name?: string }> {
    requireWrite('showToPlayers', options);
    const g: any = (globalThis as any).game;
    const JournalClass: any =
      (globalThis as any).foundry?.documents?.collections?.Journal ?? (globalThis as any).Journal;
    if (!JournalClass) throw new Error('Foundry Journal API not available');

    const userIds = (options.users ?? []).map(name => {
      const exact = g.users?.get?.(name) ?? g.users?.find?.((u: any) => u.name === name);
      const user =
        exact ?? g.users?.find?.((u: any) => u.name?.toLowerCase() === name.toLowerCase());
      if (!user) throw new Error(`User not found: ${name}`);
      return user;
    });
    const to: string[] | 'all' = userIds.length ? userIds.map((u: any) => u.name) : 'all';

    if (options.image) {
      if (options.journal) throw new Error('Pass either image or journal, not both');
      JournalClass.showImage(options.image, {
        users: userIds.map((u: any) => u.id),
        ...(options.title ? { title: options.title } : {}),
      });
      return { shown: 'image', to };
    }

    if (!options.journal) throw new Error('Pass image or journal');
    const entry =
      g.journal?.get?.(options.journal) ??
      g.journal?.find?.((j: any) => j.name === options.journal) ??
      g.journal?.find?.((j: any) => j.name?.toLowerCase() === options.journal!.toLowerCase());
    if (!entry) throw new Error(`Journal not found: ${options.journal}`);
    let doc = entry;
    if (options.page) {
      const pages: any[] = Array.from(entry.pages?.contents ?? entry.pages ?? []);
      doc =
        pages.find(p => p.id === options.page) ??
        pages.find(p => p.name === options.page) ??
        pages.find(p => p.name?.toLowerCase() === options.page!.toLowerCase());
      if (!doc) throw new Error(`Page not found in "${entry.name}": ${options.page}`);
    }
    await JournalClass.show(doc, { force: !!options.force, users: userIds.map((u: any) => u.id) });
    return { shown: options.page ? 'page' : 'journal', to, name: doc.name };
  }

  /**
   * World macros, with their author and whether the bridge may run them (only macros whose
   * author is a GM). search matches the name or the id.
   */
  listMacros(options: { search?: string } = {}): Array<{
    id: string;
    name: string;
    type: string;
    folder: string | null;
    author: string | null;
    runnable: boolean;
  }> {
    const g: any = (globalThis as any).game;
    const term = options.search?.trim().toLowerCase();
    return Array.from(g?.macros?.contents ?? g?.macros ?? [])
      .filter(
        (m: any) =>
          !term ||
          String(m.name).toLowerCase().includes(term) ||
          String(m.id).toLowerCase() === term
      )
      .map((m: any) => {
        const author = macroAuthor(m);
        return {
          id: m.id,
          name: m.name,
          type: m.type,
          folder: m.folder?.name ?? null,
          author: author?.name ?? null,
          runnable: !!author?.isGM,
        };
      });
  }

  /**
   * Run a world macro by id (or Macro.<id> uuid). Only macros whose author is a GM can run,
   * so a player-made macro never executes with the bridge's GM authority. Script macros get
   * the arguments as `scope` (and as `args` when Advanced Macros is active). This never
   * executes code sent by the caller.
   */
  async runMacro(options: { macro: string; args?: Record<string, any> }): Promise<{
    id: string;
    name: string;
    type: string;
    result?: unknown;
  }> {
    requireWrite('runMacro', options);
    const g: any = (globalThis as any).game;
    const raw = String(options.macro ?? '').trim();
    const id = raw.startsWith('Macro.') ? raw.slice('Macro.'.length) : raw;
    const macro = id ? g.macros?.get?.(id) : null;
    if (!macro) {
      const byName = g.macros?.find?.((m: any) => m.name?.toLowerCase() === raw.toLowerCase());
      throw new Error(
        byName
          ? `run-macro takes a macro id, not a name: "${byName.name}" has id ${byName.id}`
          : `Macro not found: ${raw} (use list-macros to get the id)`
      );
    }
    const author = macroAuthor(macro);
    if (!author?.isGM) {
      throw new Error(
        `Only macros created by a GM can be run; "${macro.name}" was created by ${
          author?.name ?? 'an unknown or deleted user'
        }`
      );
    }
    const scope = { ...(options.args ?? {}), args: options.args ?? {} };
    const result = await macro.execute(scope);
    return { id: macro.id, name: macro.name, type: macro.type, ...jsonSafeResult(result) };
  }
}

/** The User who created a macro (v13+: Macro#author), or null if unknown or deleted. */
function macroAuthor(macro: any): any {
  const g: any = (globalThis as any).game;
  const author = macro?.author;
  if (author && typeof author === 'object') return author;
  const id = typeof author === 'string' ? author : macro?._source?.author;
  return id ? (g?.users?.get?.(id) ?? null) : null;
}

/** A macro's return value, if it can be sent back as JSON (documents become their id/name). */
function jsonSafeResult(value: unknown): { result?: unknown } {
  if (value === undefined) return {};
  if (value && typeof value === 'object' && 'documentName' in (value as any)) {
    const v: any = value;
    return { result: { documentName: v.documentName, id: v.id, name: v.name } };
  }
  try {
    const text = JSON.stringify(value);
    if (text === undefined) return {};
    if (text.length > 5000) return { result: `${text.slice(0, 5000)}…` };
    return { result: JSON.parse(text) };
  } catch {
    return { result: String(value) };
  }
}

function requireWrite(operation: string, data: unknown): void {
  const check = permissionManager.checkWritePermission(operation);
  if (!check.allowed) throw new Error(`${ERROR_MESSAGES.ACCESS_DENIED}: ${check.reason}`);
  permissionManager.auditPermissionCheck(operation, check, data);
}
