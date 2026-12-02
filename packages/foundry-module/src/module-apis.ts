import { ERROR_MESSAGES } from './constants.js';
import { permissionManager } from './permissions.js';

/**
 * Generic access to the world for an AI assistant that prepares sessions and helps the GM during play:
 * - listModuleApis / callModuleApi: discover and call the browser API of any active module
 *   (game.modules.get(id).api, plus known globals such as game.itempiles.API or window.plutonium).
 * - manageDocuments: create, update, delete, get or list any document type, including documents
 *   embedded in a scene (walls, lights, notes, tiles, regions, sounds, tokens) or in an actor.
 * - fateforgeRules: the optional-rules API of the fateforge-es module, when it is active.
 * - plutoniumImport: import 5etools content with Plutonium into the world or a compendium.
 * Every call that can change something requires Allow Write Operations.
 */

const g = (): any => (globalThis as any).game;
const w = (): any => globalThis as any;

function requireWrite(operation: string, data: unknown): void {
  const check = permissionManager.checkWritePermission(operation);
  if (!check.allowed) throw new Error(`${ERROR_MESSAGES.ACCESS_DENIED}: ${check.reason}`);
  permissionManager.auditPermissionCheck(operation, check, data);
}

/** Extra entry points of modules whose API is not (only) at game.modules.get(id).api. */
const GLOBALS: Record<string, () => any> = {
  'item-piles': () => g().itempiles?.API,
  plutonium: () => w().plutonium,
  'fateforge-es': () => g().fateforge,
  babele: () => g().babele,
  'dice-so-nice': () => g().dice3d,
  tagger: () => w().Tagger,
  socketlib: () => w().socketlib,
  'lib-wrapper': () => w().libWrapper,
};

/** Short usage notes for the modules an assistant uses most. */
const GUIDES: Record<string, string> = {
  'item-piles':
    'game.itempiles.API. Useful: createItemPile({position:{x,y}, sceneId, items, actor}), turnTokensIntoItemPiles(tokens, {pileSettings:{type:"merchant"}}), ' +
    'addItems(target, items), removeItems(target, items), addCurrencies(target, "10gp"), transferItems(source, target, items), ' +
    'openItemPile(target). Targets can be passed as {"$uuid": "..."}.',
  'fateforge-es':
    'Prefer the fateforge-rules tool. game.fateforge: corromper(actor, tipo 1=temporal|2=permanente, n, motivo), quitarCorrupcion, aceptarCanker(actor), ' +
    'horror([actors], cd), locura(actor, "corto"|"largo"|"indefinida"), herir(actor), curarHerida(actor, id), darCanker(actor, uuid), ordenPesadilla(actor, orden), panelGM().',
  'wgtgm-mini-calendar': 'Prefer the manage-calendar tool for dates and calendars.',
  'campaign-codex': 'Prefer the codex-* tools (codex-create, codex-link, codex-set-description, codex-shop-add-items).',
  plutonium: 'Prefer the plutonium-import tool to bring 5etools monsters, spells, items… into the world or a compendium.',
  tagger: 'window.Tagger: getByTag(tags, {sceneId}), addTags(documents, tags), removeTags(documents, tags), hasTags(document, tags).',
  'dice-so-nice': 'game.dice3d.showForRoll(roll, user, synchronize) shows a 3D roll.',
};

function rootFor(moduleId: string): any {
  const mod = g().modules.get(moduleId);
  if (!mod?.active) throw new Error(`Module not active: ${moduleId}`);
  return GLOBALS[moduleId]?.() ?? mod.api;
}

/** Function names (own and inherited, not Object's) with their parameter list, read from the source. */
function describeFunctions(obj: any, depth = 0, prefix = ''): string[] {
  if (!obj || depth > 1) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  let p = obj;
  while (p && p !== Object.prototype && p !== Function.prototype) {
    for (const k of Object.getOwnPropertyNames(p)) {
      if (k === 'constructor' || k.startsWith('_') || seen.has(k)) continue;
      seen.add(k);
      let v: any;
      try {
        v = obj[k];
      } catch {
        continue;
      }
      if (typeof v === 'function') {
        const src = Function.prototype.toString.call(v);
        const params = src.match(/^[^(]*\(([^)]*)\)/)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
        out.push(`${prefix}${k}(${params.slice(0, 120)})`);
      } else if (v && typeof v === 'object' && depth === 0 && !Array.isArray(v)) {
        out.push(...describeFunctions(v, depth + 1, `${prefix}${k}.`));
      }
    }
    p = Object.getPrototypeOf(p);
  }
  return out.slice(0, 300);
}

/** Documents become {uuid, name, type}; everything else is copied as JSON, trimmed to a sane size. */
export function serialize(value: any, depth = 0): any {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'function') return '[function]';
  if (typeof value !== 'object') return value;
  if (value.documentName && value.uuid) return { uuid: value.uuid, name: value.name, type: value.type ?? value.documentName };
  if (value.document?.uuid) return serialize(value.document, depth);
  if (depth > 4) return '[…]';
  if (Array.isArray(value) || value instanceof Set) return Array.from(value).slice(0, 200).map(v => serialize(v, depth + 1));
  if (value instanceof Map) return Object.fromEntries(Array.from(value.entries()).slice(0, 200).map(([k, v]) => [String(k), serialize(v, depth + 1)]));
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value).slice(0, 200)) if (typeof v !== 'function') out[k] = serialize(v, depth + 1);
  return out;
}

/** {"$uuid": "..."} anywhere in the arguments becomes the document. */
async function resolveArgs(value: any): Promise<any> {
  if (Array.isArray(value)) return Promise.all(value.map(resolveArgs));
  if (value && typeof value === 'object') {
    if (typeof value.$uuid === 'string' && Object.keys(value).length === 1) {
      const doc = await w().fromUuid(value.$uuid);
      if (!doc) throw new Error(`Document not found: ${value.$uuid}`);
      return doc;
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) out[k] = await resolveArgs(v);
    return out;
  }
  return value;
}

function limit(result: any): any {
  const json = JSON.stringify(result);
  if (json && json.length > 60000) return { truncated: true, preview: json.slice(0, 60000) };
  return result;
}

/** Path segments that would leave the module API (prototype chain, constructors, function plumbing). */
const FORBIDDEN = new Set(['constructor', '__proto__', 'prototype', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__', 'call', 'apply', 'bind', 'caller', 'callee', 'arguments']);

/**
 * Walks "a.b.method" inside a module API without leaving it: no forbidden or private (_x) segments, only properties
 * that are not inherited from Object.prototype / Function.prototype, and never the Function constructor or eval.
 */
export function resolveMethod(root: any, method: string): { owner: any; fn: Function } {
  const parts = String(method ?? '').split('.').filter(Boolean);
  if (!parts.length) throw new Error('method is empty');
  let owner = root;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] as string;
    if (FORBIDDEN.has(p) || p.startsWith('_')) throw new Error(`Forbidden path segment: ${p}`);
    if (owner === null || owner === undefined) throw new Error(`Not found: ${method}`);
    // The property must come from the API object itself or its own classes, not from the base prototypes.
    let holder: any = owner;
    while (holder && !Object.prototype.hasOwnProperty.call(holder, p)) holder = Object.getPrototypeOf(holder);
    if (!holder || holder === Object.prototype || holder === Function.prototype) throw new Error(`Not part of the module API: ${p}`);
    const value = owner[p];
    if (i === parts.length - 1) {
      if (typeof value !== 'function') throw new Error(`Not a function: ${method}`);
      if (value === Function || value === (globalThis as any).eval) throw new Error('Forbidden function');
      return { owner, fn: value };
    }
    owner = value;
  }
  throw new Error(`Not found: ${method}`);
}

export class ModuleApis {
  listModuleApis(data: { module?: string }): any {
    const game = g();
    if (data?.module) {
      const root = rootFor(data.module);
      return {
        module: data.module,
        guide: GUIDES[data.module] ?? null,
        methods: describeFunctions(root),
        apiAt: GLOBALS[data.module] ? 'global' : 'game.modules.get(id).api',
      };
    }
    const modules = Array.from(game.modules)
      .filter((m: any) => m.active)
      .map((m: any) => {
        let root: any;
        try {
          root = GLOBALS[m.id]?.() ?? m.api;
        } catch {
          root = undefined;
        }
        return { id: m.id, title: m.title, version: m.version, hasApi: !!root, guide: GUIDES[m.id] ? true : undefined };
      });
    return { modules, hint: 'Call again with {module} for the method list and usage guide.' };
  }

  async callModuleApi(data: { module: string; method: string; args?: any[] }): Promise<any> {
    requireWrite('callModuleApi', data);
    const root = rootFor(data.module);
    if (!root) throw new Error(`Module ${data.module} exposes no API`);
    const { owner, fn } = resolveMethod(root, data.method);
    const args = await resolveArgs(data.args ?? []);
    const result = await fn.apply(owner, args);
    return limit({ result: serialize(result) });
  }

  async manageDocuments(data: {
    action: 'get' | 'list' | 'create' | 'update' | 'delete';
    documentName?: string;
    parent?: string;
    uuid?: string;
    data?: any;
    filter?: string;
    pack?: string;
  }): Promise<any> {
    const game = g();
    const { action } = data;
    if (action !== 'get' && action !== 'list') requireWrite('manageDocuments', data);
    if (action === 'get') {
      const doc = await w().fromUuid(String(data.uuid));
      if (!doc) throw new Error(`Document not found: ${data.uuid}`);
      return limit({ document: doc.toObject() });
    }
    const parent = data.parent ? await w().fromUuid(data.parent) : null;
    if (data.parent && !parent) throw new Error(`Parent not found: ${data.parent}`);
    const name = String(data.documentName ?? '');
    if (action === 'list') {
      let docs: any[];
      if (parent) docs = Array.from(parent.getEmbeddedCollection(name) ?? []);
      else if (data.pack) docs = Array.from((await game.packs.get(data.pack)?.getIndex()) ?? []);
      else docs = Array.from(game.collections.get(name) ?? []);
      const f = data.filter?.toLowerCase();
      const rows = docs
        .filter((d: any) => !f || String(d.name ?? '').toLowerCase().includes(f))
        .slice(0, 200)
        .map((d: any) => ({ uuid: d.uuid, id: d._id ?? d.id, name: d.name, type: d.type, folder: d.folder?.name ?? d.folder ?? undefined }));
      return { count: docs.length, documents: rows };
    }
    if (action === 'create') {
      const entries = Array.isArray(data.data) ? data.data : [data.data];
      const created = parent
        ? await parent.createEmbeddedDocuments(name, entries)
        : await (w().CONFIG[name]?.documentClass ?? w()[name]).createDocuments(entries, data.pack ? { pack: data.pack } : {});
      return { created: serialize(created) };
    }
    if (action === 'update') {
      if (data.uuid) {
        const doc = await w().fromUuid(data.uuid);
        if (!doc) throw new Error(`Document not found: ${data.uuid}`);
        return { updated: serialize(await doc.update(data.data)) };
      }
      const entries = Array.isArray(data.data) ? data.data : [data.data];
      const updated = parent
        ? await parent.updateEmbeddedDocuments(name, entries)
        : await (w().CONFIG[name]?.documentClass ?? w()[name]).updateDocuments(entries, data.pack ? { pack: data.pack } : {});
      return { updated: serialize(updated) };
    }
    if (action === 'delete') {
      const doc = await w().fromUuid(String(data.uuid));
      if (!doc) throw new Error(`Document not found: ${data.uuid}`);
      await doc.delete();
      return { deleted: data.uuid };
    }
    throw new Error(`Unknown action: ${action}`);
  }

  async fateforgeRules(data: { action: string; actor?: string; actors?: string[]; tipo?: string; n?: number; cd?: number; motivo?: string; uuid?: string; orden?: string; id?: string }): Promise<any> {
    const F = g().fateforge;
    if (!F) throw new Error('fateforge-es is not active in this world');
    const actorDe = async (ref?: string) => {
      const a = ref ? (await w().fromUuid(ref)) ?? g().actors.getName(ref) ?? g().actors.get(ref) : null;
      if (!a) throw new Error(`Actor not found: ${ref}`);
      return a;
    };
    const estado = (a: any) => {
      const c = F.casillas(a);
      const n = F.R.cuenta(c);
      return {
        actor: a.name,
        corrupcion: { ...n, fase: F.R.fase(c) },
        locuras: a.effects.filter((e: any) => e.getFlag('fateforge-es', 'tipo') === 'locura').map((e: any) => e.name),
        heridas: a.getFlag('fateforge-es', 'heridas') ?? [],
        umbralHeridas: F.umbralHeridas(a),
        agotamiento: a.system.attributes?.exhaustion ?? 0,
        canker: a.items.filter((i: any) => i.getFlag('fateforge-es', 'canker')).map((i: any) => i.name),
        despertar: !!a.getFlag('fateforge-es', 'despertar'),
      };
    };
    if (data.action === 'status') {
      if (data.actor) return estado(await actorDe(data.actor));
      return { party: g().actors.filter((a: any) => a.type === 'character' && a.hasPlayerOwner).map(estado) };
    }
    requireWrite('fateforgeRules', data);
    const a = data.actor ? await actorDe(data.actor) : null;
    const tipo = data.tipo === 'permanente' ? 2 : 1;
    switch (data.action) {
      case 'corrupt': await F.corromper(a, tipo, data.n ?? 1, data.motivo ?? 'decisión del GM'); break;
      case 'purify': await F.quitarCorrupcion(a, tipo, data.n ?? 1); break;
      case 'accept-canker': await F.aceptarCanker(a); break;
      case 'horror': await F.horror(await Promise.all((data.actors ?? [data.actor]).map(actorDe)), data.cd ?? 15); break;
      case 'fluids': await F.fluidos(await Promise.all((data.actors ?? [data.actor]).map(actorDe)), data.cd ?? 15); break;
      case 'madness': await F.locura(a, data.tipo ?? 'corto'); break;
      case 'wound': await F.herir(a); break;
      case 'heal-wound': await F.curarHerida(a, data.id ?? null); break;
      case 'give-canker': await F.darCanker(a, data.uuid); break;
      case 'nightmare-order': await F.ordenPesadilla(a, data.orden ?? ''); break;
      default: throw new Error(`Unknown action: ${data.action}`);
    }
    return a ? estado(a) : { ok: true };
  }

  async plutoniumImport(data: { type: string; name: string; source?: string; pack?: string }): Promise<any> {
    requireWrite('plutoniumImport', data);
    const P = w().plutonium?.importer;
    const D = w().DataUtil;
    if (!P || !D) throw new Error('Plutonium is not active in this world');
    const tipo = data.type;
    const fichero: Record<string, () => Promise<any[]>> = {
      monster: async () => (await D.monster.pLoadAll?.()) ?? [],
      spell: async () => (await D.spell.pLoadAll?.()) ?? [],
      item: async () => (await D.item.loadJSON()).item,
      race: async () => (await D.race.loadJSON()).race,
      background: async () => (await (await fetch('modules/plutonium/data/backgrounds.json')).json()).background,
      feat: async () => (await (await fetch('modules/plutonium/data/feats.json')).json()).feat,
      optionalfeature: async () => (await (await fetch('modules/plutonium/data/optionalfeatures.json')).json()).optionalfeature,
    };
    if (!fichero[tipo]) throw new Error(`type must be one of ${Object.keys(fichero).join(', ')}`);
    const lista = await fichero[tipo]();
    const n = data.name.toLowerCase();
    const ent = lista.find((e: any) => e.name?.toLowerCase() === n && (!data.source || e.source === data.source)) ?? lista.find((e: any) => e.name?.toLowerCase() === n);
    if (!ent) throw new Error(`Not found in 5etools data: ${tipo} ${data.name}${data.source ? ` (${data.source})` : ''}`);
    const imp = await P.pGetImporter({ prop: tipo });
    const opts = new P.ImportOpts(data.pack ? { pack: g().packs.get(data.pack) } : {});
    const res = await imp.pImportEntry(ent, opts);
    return { imported: `${ent.name} (${ent.source})`, result: serialize(res?.imported ?? res) };
  }
}
