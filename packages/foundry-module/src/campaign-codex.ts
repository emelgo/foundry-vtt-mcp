import { ERROR_MESSAGES } from './constants.js';
import { permissionManager } from './permissions.js';
import { markdownToHTML } from './data-access.js';

/**
 * Campaign Codex (module "campaign-codex") for worldbuilding: create its sheets (NPCs,
 * locations, shops, regions, groups, quests), describe them, link them and stock shops.
 *
 * Everything goes through Campaign Codex's own manager (game.campaignCodex) and content
 * helper, so links are two-way and sheets look exactly as if made by hand.
 */

export const CODEX_TYPES = ['npc', 'location', 'shop', 'region', 'group', 'quest'] as const;
export type CodexType = (typeof CODEX_TYPES)[number];

/** Link fields that hold other sheets (or actors/scenes), as Campaign Codex names them. */
const LINK_FIELDS = [
  'linkedActor',
  'linkedLocation',
  'linkedLocations',
  'linkedNPCs',
  'linkedShops',
  'linkedRegions',
  'linkedGroups',
  'linkedQuests',
  'linkedScene',
  'linkedStandardJournals',
  'associates',
  'members',
  'parentRegion',
  'parentRegions',
] as const;

/** Which manager method links two sheet types (in that argument order). */
const LINKERS: Record<string, { method: string; order: [CodexType, CodexType] }> = {
  'location|npc': { method: 'linkLocationToNPC', order: ['location', 'npc'] },
  'npc|region': { method: 'linkRegionToNPC', order: ['region', 'npc'] },
  'location|shop': { method: 'linkLocationToShop', order: ['location', 'shop'] },
  'region|shop': { method: 'linkRegionToShop', order: ['region', 'shop'] },
  'npc|shop': { method: 'linkShopToNPC', order: ['shop', 'npc'] },
  'npc|npc': { method: 'linkNPCToNPC', order: ['npc', 'npc'] },
  'location|region': { method: 'linkRegionToLocation', order: ['region', 'location'] },
  'region|region': { method: 'linkRegionToRegion', order: ['region', 'region'] },
};

/** Pairs create-link supports, for error messages and the tool description. */
export const SUPPORTED_LINKS = [
  ...Object.keys(LINKERS).map(k => k.replace('|', '↔')),
  'group↔any (member)',
];

const g = (): any => (globalThis as any).game;

function requireWrite(operation: string, data: unknown): void {
  const check = permissionManager.checkWritePermission(operation);
  if (!check.allowed) throw new Error(`${ERROR_MESSAGES.ACCESS_DENIED}: ${check.reason}`);
  permissionManager.auditPermissionCheck(operation, check, data);
}

function codexApi(): { manager: any; helper: any } {
  const game = g();
  const module = game.modules?.get?.('campaign-codex');
  const manager = game.campaignCodex;
  const helper = module?.api?.journalContentHelper;
  if (!module?.active || !manager || !helper) {
    throw new Error('Campaign Codex is not active in this world');
  }
  return { manager, helper };
}

export function codexType(journal: any): CodexType | null {
  const type = String(journal?.getFlag?.('campaign-codex', 'type') ?? '').toLowerCase();
  return (CODEX_TYPES as readonly string[]).includes(type) ? (type as CodexType) : null;
}

/** A Campaign Codex sheet by uuid, id or exact name (case-insensitive as a fallback). */
export function findCodexSheet(identifier: string): any {
  const game = g();
  const all: any[] = Array.from(game.journal?.contents ?? game.journal ?? []).filter((j: any) =>
    codexType(j)
  );
  const byId = all.find(j => j.uuid === identifier || j.id === identifier);
  if (byId) return byId;
  let matches = all.filter(j => j.name === identifier);
  if (!matches.length)
    matches = all.filter(j => j.name?.toLowerCase() === identifier.toLowerCase());
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(
      `Several Campaign Codex sheets are named "${identifier}"; use a uuid: ${matches.map(j => j.uuid).join(', ')}`
    );
  }
  throw new Error(`Campaign Codex sheet not found: ${identifier}`);
}

function toHtml(content: string, format?: 'html' | 'markdown'): string {
  return format === 'markdown' ? markdownToHTML(content) : content;
}

/** Plain text from HTML, short. */
function plain(html: unknown, max = 2000): string {
  if (typeof html !== 'string') return '';
  const text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export class CampaignCodexTools {
  /** Sheets, optionally of one type and/or matching a name. */
  listSheets(
    options: { type?: CodexType; search?: string } = {}
  ): Array<{ uuid: string; name: string; type: CodexType }> {
    codexApi();
    const term = options.search?.trim().toLowerCase();
    return Array.from(g().journal?.contents ?? [])
      .map((j: any) => ({ j, type: codexType(j) }))
      .filter(
        ({ j, type }) =>
          type &&
          (!options.type || type === options.type) &&
          (!term || j.name.toLowerCase().includes(term))
      )
      .map(({ j, type }) => ({ uuid: j.uuid, name: j.name, type: type as CodexType }));
  }

  /** A sheet's description (as text, if the caller may read it) and its links by name. */
  async getSheet(options: { sheet: string }): Promise<Record<string, any>> {
    const { helper } = codexApi();
    const journal = findCodexSheet(options.sheet);
    const data = journal.getFlag('campaign-codex', 'data') ?? {};
    const links: Record<string, Array<{ uuid: string; name: string }>> = {};
    for (const field of LINK_FIELDS) {
      const raw = data[field];
      const uuids: string[] = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(
        (u: unknown) => typeof u === 'string'
      );
      if (!uuids.length) continue;
      const entries = [];
      for (const uuid of uuids) {
        const doc = await (globalThis as any).fromUuid?.(uuid).catch?.(() => null);
        entries.push({ uuid, name: doc?.name ?? '(missing)' });
      }
      links[field] = entries;
    }
    const inventory = Array.isArray(data.inventory)
      ? data.inventory.map((i: any) => ({
          name: i.name ?? i.itemName ?? i.uuid,
          quantity: i.quantity,
          infinite: !!i.infinite,
        }))
      : undefined;
    return {
      uuid: journal.uuid,
      name: journal.name,
      type: codexType(journal),
      description: plain(helper.get(journal, 'info')),
      ...(Object.keys(links).length ? { links } : {}),
      ...(inventory?.length ? { inventory, markup: data.markup ?? 1 } : {}),
    };
  }

  /** Create a sheet of a type, with an optional description and (for NPCs) a linked actor. */
  async createSheet(options: {
    type: CodexType;
    name: string;
    description?: string;
    format?: 'html' | 'markdown';
    actor?: string;
    playersCanSee?: boolean;
  }): Promise<{ uuid: string; name: string; type: CodexType }> {
    requireWrite('createJournal', options);
    const { manager, helper } = codexApi();
    const name = options.name?.trim();
    if (!name) throw new Error('name is required');
    if (!(CODEX_TYPES as readonly string[]).includes(options.type)) {
      throw new Error(`type must be one of ${CODEX_TYPES.join(', ')}`);
    }

    let journal: any;
    switch (options.type) {
      case 'npc': {
        let actor = null;
        if (options.actor) {
          const game = g();
          actor =
            game.actors?.get?.(options.actor) ??
            game.actors?.find?.((a: any) => a.name === options.actor) ??
            game.actors?.find?.((a: any) => a.name?.toLowerCase() === options.actor!.toLowerCase());
          if (!actor) throw new Error(`Actor not found: ${options.actor}`);
        }
        journal = await manager.createNPCJournal(actor, name, false);
        break;
      }
      case 'location':
        journal = await manager.createLocationJournal(name);
        break;
      case 'shop':
        journal = await manager.createShopJournal(name);
        break;
      case 'region':
        journal = await manager.createRegionJournal(name);
        break;
      case 'group':
        journal = await manager.createGroupJournal(name);
        break;
      case 'quest':
        journal = await manager.createQuestJournal(name);
        break;
    }
    // The manager returns nothing when the same name is already being created.
    journal ??= Array.from(g().journal?.contents ?? []).find(
      (j: any) => j.name === name && codexType(j) === options.type
    );
    if (!journal) throw new Error('Campaign Codex did not create the sheet');

    if (options.description)
      await helper.set(journal, 'info', toHtml(options.description, options.format));
    if (options.playersCanSee) {
      const LEVELS: any = (globalThis as any).CONST?.DOCUMENT_OWNERSHIP_LEVELS ?? { OBSERVER: 2 };
      await journal.update({ 'ownership.default': LEVELS.OBSERVER });
    }
    return { uuid: journal.uuid, name: journal.name, type: options.type };
  }

  /** Replace a sheet's description. */
  async setDescription(options: {
    sheet: string;
    description: string;
    format?: 'html' | 'markdown';
  }): Promise<Record<string, any>> {
    requireWrite('createJournal', options);
    const { helper } = codexApi();
    const journal = findCodexSheet(options.sheet);
    await helper.set(journal, 'info', toHtml(options.description, options.format));
    return { uuid: journal.uuid, name: journal.name, updated: 'description' };
  }

  /** Link two sheets both ways, or add a sheet to a group. */
  async linkSheets(options: { from: string; to: string }): Promise<Record<string, any>> {
    requireWrite('createJournal', options);
    const { manager } = codexApi();
    const a = findCodexSheet(options.from);
    const b = findCodexSheet(options.to);
    if (a.uuid === b.uuid) throw new Error('Cannot link a sheet to itself');
    const ta = codexType(a)!;
    const tb = codexType(b)!;

    if (ta === 'group' || tb === 'group') {
      const [group, member] = ta === 'group' ? [a, b] : [b, a];
      const data = foundry().utils.deepClone(group.getFlag('campaign-codex', 'data') ?? {});
      const members = new Set<string>(data.members ?? []);
      members.add(member.uuid);
      data.members = [...members];
      await group.setFlag('campaign-codex', 'data', data);
      return { linked: [group.name, member.name], as: 'group member' };
    }

    const key = [ta, tb].sort().join('|');
    const linker = LINKERS[key];
    if (!linker) {
      throw new Error(
        `Campaign Codex cannot link ${ta} and ${tb}. Supported: ${SUPPORTED_LINKS.join(', ')}`
      );
    }
    const [first, second] = linker.order[0] === ta ? [a, b] : [b, a];
    await manager[linker.method](first, second);
    return { linked: [first.name, second.name], as: `${linker.order[0]}↔${linker.order[1]}` };
  }

  /** Add items (by uuid, e.g. a compendium entry, or world item name/id) to a shop. */
  async addShopItems(options: {
    shop: string;
    items: Array<{ uuid?: string; name?: string; quantity?: number }>;
    markup?: number;
  }): Promise<Record<string, any>> {
    requireWrite('createJournal', options);
    const { manager } = codexApi();
    const shop = findCodexSheet(options.shop);
    if (codexType(shop) !== 'shop') throw new Error(`"${shop.name}" is not a shop`);
    if (!options.items?.length) throw new Error('items is required');

    const added = [];
    for (const entry of options.items) {
      let item: any = null;
      if (entry.uuid) item = await (globalThis as any).fromUuid(entry.uuid);
      else if (entry.name) {
        const game = g();
        item =
          game.items?.get?.(entry.name) ??
          game.items?.find?.((i: any) => i.name === entry.name) ??
          game.items?.find?.((i: any) => i.name?.toLowerCase() === entry.name!.toLowerCase());
      }
      if (!item || item.documentName !== 'Item') {
        throw new Error(`Item not found: ${entry.uuid ?? entry.name ?? '(no uuid or name)'}`);
      }
      const quantity = Math.max(1, Math.floor(entry.quantity ?? 1));
      await manager.addItemToShop(shop, item, quantity);
      added.push({ name: item.name, quantity });
    }
    if (options.markup !== undefined) {
      if (!Number.isFinite(options.markup) || options.markup < 0)
        throw new Error('markup must be >= 0');
      await shop.setFlag('campaign-codex', 'data.markup', options.markup);
    }
    const data = shop.getFlag('campaign-codex', 'data') ?? {};
    return {
      shop: shop.name,
      added,
      inventorySize: (data.inventory ?? []).length,
      markup: data.markup ?? 1,
    };
  }
}

function foundry(): any {
  return (globalThis as any).foundry;
}
