import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

/**
 * Tools to prepare sessions end to end and to help the GM during play, using every active module.
 * The Foundry side lives in foundry-module/src/module-apis.ts.
 */

export const ListModuleApisSchema = z.object({ module: z.string().trim().min(1).optional() }).strict();

export const CallModuleApiSchema = z
  .object({
    module: z.string().trim().min(1),
    method: z.string().trim().min(1),
    args: z.array(z.any()).optional(),
  })
  .strict();

export const ManageDocumentsSchema = z
  .object({
    action: z.enum(['get', 'list', 'create', 'update', 'delete']),
    documentName: z.string().trim().min(1).optional(),
    parent: z.string().trim().min(1).optional(),
    uuid: z.string().trim().min(1).optional(),
    pack: z.string().trim().min(1).optional(),
    filter: z.string().optional(),
    data: z.any().optional(),
  })
  .strict()
  .refine(v => (['get', 'delete'].includes(v.action) ? !!v.uuid : true), { message: 'get and delete need uuid' })
  .refine(v => (['list', 'create'].includes(v.action) ? !!v.documentName : true), { message: 'list and create need documentName' })
  .refine(v => (['create', 'update'].includes(v.action) ? v.data !== undefined : true), { message: 'create and update need data' });

export const FateforgeRulesSchema = z
  .object({
    action: z.enum(['status', 'corrupt', 'purify', 'accept-canker', 'horror', 'fluids', 'madness', 'wound', 'heal-wound', 'give-canker', 'nightmare-order']),
    actor: z.string().trim().min(1).optional(),
    actors: z.array(z.string().trim().min(1)).optional(),
    tipo: z.string().optional(),
    n: z.number().int().min(1).optional(),
    cd: z.number().int().min(1).optional(),
    motivo: z.string().optional(),
    uuid: z.string().optional(),
    orden: z.string().optional(),
    id: z.string().optional(),
  })
  .strict();

export const PlutoniumImportSchema = z
  .object({
    type: z.enum(['monster', 'spell', 'item', 'race', 'background', 'feat', 'optionalfeature']),
    name: z.string().trim().min(1),
    source: z.string().trim().optional(),
    pack: z.string().trim().optional(),
  })
  .strict();

export class ModuleApiTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: { foundryClient: FoundryClient; logger: Logger }) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'ModuleApiTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'list-module-apis',
        description:
          'Discover what the active modules offer. Without arguments: active modules and whether they expose an API. ' +
          'With {module}: its method list (with parameter names) and a short usage guide for the main ones ' +
          '(item-piles, fateforge-es, tagger, dice-so-nice…). Read-only. Use before call-module-api.',
        inputSchema: { type: 'object', properties: { module: { type: 'string', description: 'Module id, e.g. "item-piles".' } } },
      },
      {
        name: 'call-module-api',
        description:
          'Call a method of the browser API of an active module (game.modules.get(id).api or its known global, ' +
          'e.g. game.itempiles.API). Pass documents as {"$uuid": "Actor.abc…"}; returned documents come back as {uuid, name, type}. ' +
          'Use list-module-apis first to learn the method names. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            module: { type: 'string', description: 'Module id.' },
            method: { type: 'string', description: 'Method path inside the API, e.g. "createItemPile" or "importer.pGetImporter".' },
            args: { type: 'array', description: 'Arguments in order (JSON).', items: {} },
          },
          required: ['module', 'method'],
        },
      },
      {
        name: 'manage-documents',
        description:
          'Generic access to any Foundry document, for preparing sessions: get/list/create/update/delete. ' +
          'Top level: documentName (Actor, Item, JournalEntry, Scene, RollTable, Macro, Playlist, Folder, Cards…). ' +
          'Embedded: parent = uuid of the scene/actor/journal and documentName = Wall, AmbientLight, AmbientSound, Note, Tile, ' +
          'Region, Token, Drawing, MeasuredTemplate, Item, ActiveEffect, JournalEntryPage… data = object or array of objects in ' +
          'Foundry format (update entries need _id unless uuid is given). list accepts filter (name contains) and pack (compendium id). ' +
          'get/list are read-only; create/update/delete require Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['get', 'list', 'create', 'update', 'delete'] },
            documentName: { type: 'string' },
            parent: { type: 'string', description: 'uuid of the parent document for embedded documents.' },
            uuid: { type: 'string', description: 'Document uuid for get, update (one document) and delete.' },
            pack: { type: 'string', description: 'Compendium id for list or create.' },
            filter: { type: 'string' },
            data: { description: 'Document data (object or array).' },
          },
          required: ['action'],
        },
      },
      {
        name: 'fateforge-rules',
        description:
          'Fateforge optional rules (module fateforge-es). status: corruption track, madness, wounds, canker gifts and Awakening of ' +
          'an actor (or of the whole party without actor). Actions: corrupt/purify {actor, tipo "temporal"|"permanente", n, motivo}, ' +
          'accept-canker {actor}, horror/fluids {actors|actor, cd 15|20|25} (rolls the saves and applies the result), ' +
          'madness {actor, tipo "corto"|"largo"|"indefinida"}, wound {actor}, heal-wound {actor, id?}, give-canker {actor, uuid}, ' +
          'nightmare-order {actor, orden}. Actions other than status require Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['status', 'corrupt', 'purify', 'accept-canker', 'horror', 'fluids', 'madness', 'wound', 'heal-wound', 'give-canker', 'nightmare-order'] },
            actor: { type: 'string', description: 'Actor uuid, id or name.' },
            actors: { type: 'array', items: { type: 'string' } },
            tipo: { type: 'string' },
            n: { type: 'number' },
            cd: { type: 'number' },
            motivo: { type: 'string' },
            uuid: { type: 'string' },
            orden: { type: 'string' },
            id: { type: 'string' },
          },
          required: ['action'],
        },
      },
      {
        name: 'plutonium-import',
        description:
          'Import a 5etools entry with Plutonium (keeps its automation) into the world, or into a compendium with pack. ' +
          'type: monster, spell, item, race, background, feat, optionalfeature; name in English as in 5etools; source optional ' +
          '(e.g. "MM", "PHB", "XPHB"). Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['monster', 'spell', 'item', 'race', 'background', 'feat', 'optionalfeature'] },
            name: { type: 'string' },
            source: { type: 'string' },
            pack: { type: 'string', description: 'Compendium id (e.g. "world.my-pack"); omit to import into the world.' },
          },
          required: ['type', 'name'],
        },
      },
    ];
  }

  handleListModuleApis(args: any) {
    return this.query('listModuleApis', ListModuleApisSchema.parse(args ?? {}));
  }
  handleCallModuleApi(args: any) {
    return this.query('callModuleApi', CallModuleApiSchema.parse(args ?? {}));
  }
  handleManageDocuments(args: any) {
    return this.query('manageDocuments', ManageDocumentsSchema.parse(args ?? {}));
  }
  handleFateforgeRules(args: any) {
    return this.query('fateforgeRules', FateforgeRulesSchema.parse(args ?? {}));
  }
  handlePlutoniumImport(args: any) {
    return this.query('plutoniumImport', PlutoniumImportSchema.parse(args ?? {}));
  }

  private async query(method: string, data: unknown): Promise<any> {
    try {
      const result = await this.foundryClient.query(`foundry-mcp-bridge.${method}`, data);
      if (result && typeof result === 'object' && result.error) throw new Error(String(result.error));
      return result;
    } catch (error) {
      this.logger.error(`${method} failed`, error);
      throw new Error(`${method} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
