import { z } from 'zod';
import { FoundryClient } from '../foundry-client.js';
import { Logger } from '../logger.js';

/**
 * Use images that are already in Foundry's data folder: create a scene from a map, set
 * actor portraits and tokens, add image pages to journals and change item images.
 * Generating and saving images is the job of a separate image MCP; these tools only point
 * world documents at the saved files. The Foundry side lives in foundry-module/src/images.ts,
 * which checks the path again (and that the file exists) before using it.
 */

const IMAGE_EXTENSIONS = [
  'apng',
  'avif',
  'bmp',
  'gif',
  'jpeg',
  'jpg',
  'png',
  'svg',
  'tiff',
  'webp',
];

/** Why a path is not a usable image inside Foundry data, or null if it is fine. */
export function dataImagePathProblem(path: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return 'bad URL encoding';
  }
  for (const p of [path, decoded]) {
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\\]/.test(p)) return 'invalid characters';
    if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith('//'))
      return 'external paths are not allowed';
    if (p.startsWith('/')) return 'use a relative path (worlds/... or assets/...)';
    if (p.split('/').some(seg => seg === '..' || seg === '.'))
      return '"." and ".." are not allowed';
    if (/[?#]/.test(p)) return 'query strings are not allowed';
  }
  if (!decoded.startsWith('worlds/') && !decoded.startsWith('assets/')) {
    return 'must be inside worlds/<world>/ or assets/ of Foundry data';
  }
  const ext = decoded.split('.').pop()?.toLowerCase() ?? '';
  if (!IMAGE_EXTENSIONS.includes(ext)) return `not an image file (${IMAGE_EXTENSIONS.join(', ')})`;
  return null;
}

const DataImagePath = z
  .string()
  .trim()
  .min(1, 'image path is required')
  .superRefine((value, ctx) => {
    const problem = dataImagePathProblem(value);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${value}: ${problem}` });
  });

const Pixels = z.number().int().positive().max(16384);

export const CreateSceneFromImageSchema = z.object({
  name: z.string().trim().min(1, 'name is required'),
  image: DataImagePath,
  width: Pixels.optional(),
  height: Pixels.optional(),
  gridSize: z.number().int().min(20).max(1000).optional(),
  gridDistance: z.number().positive().optional(),
  gridUnits: z.string().trim().min(1).optional(),
  padding: z.number().min(0).max(0.5).optional(),
  folder: z.string().trim().nullable().optional(),
  activate: z.boolean().optional(),
});

export const SetActorImageSchema = z
  .object({
    actor: z.string().trim().min(1, 'actor (name or id) is required'),
    image: DataImagePath,
    tokenImage: DataImagePath.optional(),
    updatePlacedTokens: z.boolean().optional(),
  })
  .refine(v => !v.updatePlacedTokens || !!v.tokenImage, {
    message: 'updatePlacedTokens needs tokenImage',
  });

export const AddJournalImageSchema = z.object({
  journal: z.string().trim().min(1, 'journal (name or id) is required'),
  image: DataImagePath,
  caption: z.string().trim().max(500).optional(),
  pageName: z.string().trim().min(1).optional(),
  showTitle: z.boolean().optional(),
});

export const SetItemImageSchema = z.object({
  item: z.string().trim().min(1, 'item (name or id) is required'),
  image: DataImagePath,
  actor: z.string().trim().min(1).optional(),
});

const PATH_HELP =
  'A path inside Foundry data, as saved by the image MCP: worlds/<world>/... or assets/... ' +
  '(no URLs, no absolute paths, no "..").';

export interface ImageToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
}

export class ImageTools {
  private foundryClient: FoundryClient;
  private logger: Logger;

  constructor({ foundryClient, logger }: ImageToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'ImageTools' });
  }

  getToolDefinitions() {
    return [
      {
        name: 'create-scene-from-image',
        description:
          'Create a Foundry scene from a map image already saved in Foundry data (e.g. by the ' +
          'image MCP in worlds/<world>/ai-generated-maps/). Defaults: square grid of 70 px = 5 ft, ' +
          'black at 20%, padding 0.25, token vision and fog on, no global light, players can ' +
          'observe, inactive, in the "AI Generated Maps" folder. Width and height default to ' +
          'the image size. Does not need the canvas. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Scene name.' },
            image: { type: 'string', description: `Map image. ${PATH_HELP}` },
            width: { type: 'number', description: 'Scene width in pixels (default: image width).' },
            height: {
              type: 'number',
              description: 'Scene height in pixels (default: image height).',
            },
            gridSize: { type: 'number', description: 'Pixels per grid square (default 70).' },
            gridDistance: { type: 'number', description: 'Distance per square (default 5).' },
            gridUnits: { type: 'string', description: 'Grid units (default "ft").' },
            padding: {
              type: 'number',
              description: 'Padding around the map, 0-0.5 (default 0.25).',
            },
            folder: {
              type: 'string',
              description:
                'Scene folder, created if missing (default "AI Generated Maps"; "" for no folder).',
            },
            activate: {
              type: 'boolean',
              description: 'Activate the scene for everyone after creating it (default false).',
            },
          },
          required: ['name', 'image'],
        },
      },
      {
        name: 'set-actor-image',
        description:
          "Set an actor's portrait to an image already in Foundry data and, optionally, its " +
          'token image (prototype token; with updatePlacedTokens also the tokens of that actor ' +
          'already placed on scenes). Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            actor: { type: 'string', description: 'Actor name or id.' },
            image: { type: 'string', description: `Portrait image. ${PATH_HELP}` },
            tokenImage: { type: 'string', description: `Token image (optional). ${PATH_HELP}` },
            updatePlacedTokens: {
              type: 'boolean',
              description:
                'Also change the tokens of this actor already on scenes (default false).',
            },
          },
          required: ['actor', 'image'],
        },
      },
      {
        name: 'add-journal-image',
        description:
          'Add an image page to a journal entry or quest journal (by name or id), with an optional ' +
          'caption, using an image already in Foundry data. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            journal: { type: 'string', description: 'Journal entry name or id.' },
            image: { type: 'string', description: `Image. ${PATH_HELP}` },
            caption: { type: 'string', description: 'Caption shown under the image.' },
            pageName: {
              type: 'string',
              description: 'Page name (default: the caption, or the file name).',
            },
            showTitle: { type: 'boolean', description: 'Show the page title (default false).' },
          },
          required: ['journal', 'image'],
        },
      },
      {
        name: 'set-item-image',
        description:
          "Set an item's image to a file already in Foundry data: a world item, or with actor " +
          'an item the actor owns. Requires Allow Write Operations.',
        inputSchema: {
          type: 'object',
          properties: {
            item: { type: 'string', description: 'Item name or id.' },
            image: { type: 'string', description: `Item image. ${PATH_HELP}` },
            actor: { type: 'string', description: 'Owner actor name or id (optional).' },
          },
          required: ['item', 'image'],
        },
      },
    ];
  }

  async handleCreateSceneFromImage(args: any): Promise<any> {
    return this.query('createSceneFromImage', CreateSceneFromImageSchema.parse(args ?? {}));
  }

  async handleSetActorImage(args: any): Promise<any> {
    return this.query('setActorImage', SetActorImageSchema.parse(args ?? {}));
  }

  async handleAddJournalImage(args: any): Promise<any> {
    return this.query('addJournalImage', AddJournalImageSchema.parse(args ?? {}));
  }

  async handleSetItemImage(args: any): Promise<any> {
    return this.query('setItemImage', SetItemImageSchema.parse(args ?? {}));
  }

  private async query(method: string, data: unknown): Promise<any> {
    try {
      const result = await this.foundryClient.query(`foundry-mcp-bridge.${method}`, data);
      if (result && typeof result === 'object' && result.error) {
        throw new Error(String(result.error));
      }
      return result;
    } catch (error) {
      this.logger.error(`Image ${method} failed`, error);
      throw new Error(
        `${method} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
