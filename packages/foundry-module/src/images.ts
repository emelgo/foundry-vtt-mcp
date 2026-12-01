import { ERROR_MESSAGES } from './constants.js';
import { permissionManager } from './permissions.js';

/**
 * Use images that are already in Foundry's data folder (for example the ones an external
 * image MCP saves under worlds/<world>/...): a scene from an image, actor portraits and
 * tokens, journal image pages and item images. Nothing here uploads, downloads or needs a
 * canvas: it only points documents at files that already exist.
 */

const g = (): any => (globalThis as any).game;

/** Image extensions Foundry accepts (CONST.IMAGE_FILE_EXTENSIONS). */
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
/** Most placed tokens updated by one set-actor-image call. */
const MAX_PLACED_TOKENS = 200;

/** Defaults of the scene generate-map used to create (backend.ts), kept for consistency. */
export const SCENE_DEFAULTS = {
  gridSize: 70,
  gridDistance: 5,
  gridUnits: 'ft',
  gridColor: '#000000',
  gridAlpha: 0.2,
  padding: 0.25,
  backgroundColor: '#999999',
  folder: 'AI Generated Maps',
} as const;

function requireWrite(operation: string, data: unknown): void {
  const check = permissionManager.checkWritePermission(operation);
  if (!check.allowed) throw new Error(`${ERROR_MESSAGES.ACCESS_DENIED}: ${check.reason}`);
  permissionManager.auditPermissionCheck(operation, check, data);
}

/**
 * Check that a path points at an image inside Foundry's data folder: relative, under
 * worlds/<this world>/ or assets/, no "..", no scheme, no query. Returns the path as given
 * (trimmed). Throws with the reason otherwise.
 */
export function validateDataImagePath(raw: unknown, worldId?: string): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('Image path is required');
  const path = raw.trim();
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    throw new Error(`Invalid image path (bad URL encoding): ${path}`);
  }
  for (const p of [path, decoded]) {
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\\]/.test(p)) throw new Error(`Invalid characters in image path: ${path}`);
    if (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith('//')) {
      throw new Error(`External paths are not allowed, use a path inside Foundry data: ${path}`);
    }
    if (p.startsWith('/'))
      throw new Error(`Use a relative path (worlds/... or assets/...): ${path}`);
    if (p.split('/').some(seg => seg === '..' || seg === '.')) {
      throw new Error(`"." and ".." are not allowed in image paths: ${path}`);
    }
    if (/[?#]/.test(p)) throw new Error(`Query strings are not allowed in image paths: ${path}`);
  }
  const allowedWorld = worldId ? `worlds/${worldId}/` : null;
  const inWorld = allowedWorld ? decoded.startsWith(allowedWorld) : decoded.startsWith('worlds/');
  if (!inWorld && !decoded.startsWith('assets/')) {
    throw new Error(
      `Image must be inside ${allowedWorld ?? 'worlds/<world>/'} or assets/ of Foundry data: ${path}`
    );
  }
  const ext = decoded.split('.').pop()?.toLowerCase() ?? '';
  if (!IMAGE_EXTENSIONS.includes(ext)) {
    throw new Error(`Not an image file (${IMAGE_EXTENSIONS.join(', ')}): ${path}`);
  }
  return path;
}

function routeFor(path: string): string {
  const getRoute = (globalThis as any).foundry?.utils?.getRoute;
  return typeof getRoute === 'function' ? getRoute(path) : `/${path}`;
}

/** Validate the path for this world and check that Foundry serves the file. */
async function checkedImage(raw: unknown): Promise<string> {
  const path = validateDataImagePath(raw, g()?.world?.id);
  const fetchFn: any = (globalThis as any).fetch;
  if (typeof fetchFn === 'function') {
    let ok = false;
    try {
      const res = await fetchFn(routeFor(path), { method: 'HEAD', cache: 'no-store' });
      ok = !!res?.ok;
    } catch {
      ok = false;
    }
    if (!ok) throw new Error(`Image not found in Foundry data: ${path}`);
  }
  return path;
}

/** Natural size of an image, loaded with a plain <img> (no canvas needed). */
async function imageSize(path: string): Promise<{ width: number; height: number }> {
  const ImageCtor: any = (globalThis as any).Image;
  if (typeof ImageCtor !== 'function') throw new Error('Cannot read the image size here');
  return await new Promise((resolve, reject) => {
    const img = new ImageCtor();
    const timer = setTimeout(() => reject(new Error(`Timed out loading ${path}`)), 20000);
    img.onload = () => {
      clearTimeout(timer);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`Could not load image ${path} (pass width and height)`));
    };
    img.src = routeFor(path);
  });
}

function findByNameOrId(collection: any, identifier: string, kind: string): any {
  const doc =
    collection?.get?.(identifier) ??
    collection?.find?.((d: any) => d.name === identifier) ??
    collection?.find?.((d: any) => d.name?.toLowerCase() === identifier.toLowerCase());
  if (!doc) throw new Error(`${kind} not found: ${identifier}`);
  return doc;
}

async function sceneFolderId(name: string | null): Promise<string | null> {
  if (!name) return null;
  const existing = g().folders?.find?.((f: any) => f.type === 'Scene' && f.name === name);
  if (existing) return existing.id;
  const FolderClass: any =
    (globalThis as any).foundry?.documents?.Folder ?? (globalThis as any).Folder;
  const folder = await FolderClass.create({ name, type: 'Scene', sorting: 'a' });
  return folder?.id ?? null;
}

export interface CreateSceneFromImageOptions {
  name: string;
  image: string;
  width?: number;
  height?: number;
  gridSize?: number;
  gridDistance?: number;
  gridUnits?: string;
  padding?: number;
  folder?: string | null;
  activate?: boolean;
}

export interface SetActorImageOptions {
  actor: string;
  image: string;
  tokenImage?: string;
  updatePlacedTokens?: boolean;
}

export interface AddJournalImageOptions {
  journal: string;
  image: string;
  caption?: string;
  pageName?: string;
  showTitle?: boolean;
}

export interface SetItemImageOptions {
  item: string;
  image: string;
  actor?: string;
}

export class ImageTools {
  /**
   * Build the Scene data for an image. On Foundry 14 the background lives on a Level, so
   * the scene gets its first Level the way the UI creates it (id "defaultLevel0000",
   * localized default name, background image and color) and points initialLevel at it.
   */
  buildSceneData(
    options: CreateSceneFromImageOptions & { width: number; height: number },
    folderId: string | null
  ): Record<string, any> {
    const CONST: any = (globalThis as any).CONST;
    const SceneClass: any =
      (globalThis as any).foundry?.documents?.Scene ?? (globalThis as any).Scene;
    const LevelClass: any = (globalThis as any).foundry?.documents?.Level;
    const generation = Number(g()?.release?.generation ?? 0);
    const { width, height } = options;
    const data: Record<string, any> = {
      name: options.name,
      width,
      height,
      padding: options.padding ?? SCENE_DEFAULTS.padding,
      initial: { x: Math.round(width / 2), y: Math.round(height / 2), scale: 1 },
      grid: {
        type: CONST?.GRID_TYPES?.SQUARE ?? 1,
        size: options.gridSize ?? SCENE_DEFAULTS.gridSize,
        color: SCENE_DEFAULTS.gridColor,
        alpha: SCENE_DEFAULTS.gridAlpha,
        distance: options.gridDistance ?? SCENE_DEFAULTS.gridDistance,
        units: options.gridUnits ?? SCENE_DEFAULTS.gridUnits,
      },
      tokenVision: true,
      environment: { darknessLevel: 0, globalLight: { enabled: false } },
      navigation: true,
      active: false,
      ownership: { default: CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 2 },
      ...(folderId ? { folder: folderId } : {}),
    };
    if (generation >= 14 && LevelClass) {
      const levelId: string = SceneClass?.metadata?.defaultLevelId ?? 'defaultLevel0000';
      // Same as Scene#_preCreate in the UI: the default name with the (still empty) scene as
      // parent, e.g. "Level" / "Nivel". An unsaved in-memory Scene stands in for it.
      let levelName = 'Level';
      try {
        const parent = new SceneClass({ name: options.name });
        levelName = LevelClass.defaultName?.({ parent }) ?? levelName;
      } catch {
        levelName = 'Level';
      }
      data.levels = [
        {
          _id: levelId,
          name: levelName,
          background: { src: options.image, color: SCENE_DEFAULTS.backgroundColor },
        },
      ];
      data.initialLevel = levelId;
      data.fog = { mode: CONST?.FOG_EXPLORATION_MODES?.INDIVIDUAL ?? 1, reset: Date.now() };
    } else {
      data.background = { src: options.image };
      data.backgroundColor = SCENE_DEFAULTS.backgroundColor;
      data.fog = { exploration: true, reset: Date.now() };
    }
    return data;
  }

  async createSceneFromImage(options: CreateSceneFromImageOptions): Promise<Record<string, any>> {
    requireWrite('modifyScene', options);
    const name = String(options.name ?? '').trim();
    if (!name) throw new Error('Scene name is required');
    const image = await checkedImage(options.image);

    let width = options.width ?? 0;
    let height = options.height ?? 0;
    if (!width || !height) {
      const size = await imageSize(image);
      if (width) height = Math.round((size.height * width) / size.width);
      else if (height) width = Math.round((size.width * height) / size.height);
      else ({ width, height } = size);
    }
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
      throw new Error('width and height must be positive whole numbers of pixels');
    }
    const folderName = options.folder === undefined ? SCENE_DEFAULTS.folder : options.folder;
    const folderId = await sceneFolderId(folderName ? String(folderName) : null);

    const SceneClass: any =
      (globalThis as any).foundry?.documents?.Scene ?? (globalThis as any).Scene;
    const scene = await SceneClass.create(
      this.buildSceneData({ ...options, name, image, width, height }, folderId)
    );
    if (!scene) throw new Error('Foundry did not create the scene');
    if (options.activate) await scene.activate();

    const level = scene.initialLevel ?? scene.firstLevel;
    return {
      id: scene.id,
      name: scene.name,
      image: level?.background?.src ?? scene.background?.src ?? image,
      width: scene.width,
      height: scene.height,
      grid: { size: scene.grid?.size, distance: scene.grid?.distance, units: scene.grid?.units },
      padding: scene.padding,
      ...(level ? { level: { id: level.id, name: level.name } } : {}),
      folder: scene.folder?.name ?? null,
      active: !!scene.active,
    };
  }

  async setActorImage(options: SetActorImageOptions): Promise<Record<string, any>> {
    requireWrite('setDocumentImage', options);
    if (options.updatePlacedTokens && !options.tokenImage) {
      throw new Error('updatePlacedTokens needs tokenImage');
    }
    const actor = findByNameOrId(g().actors, String(options.actor ?? ''), 'Actor');
    const image = await checkedImage(options.image);
    const tokenImage = options.tokenImage ? await checkedImage(options.tokenImage) : undefined;

    const update: Record<string, any> = { img: image };
    if (tokenImage) update['prototypeToken.texture.src'] = tokenImage;
    await actor.update(update);

    const placed: Array<{ scene: string; token: string }> = [];
    if (tokenImage && options.updatePlacedTokens) {
      for (const scene of Array.from<any>(g().scenes?.contents ?? g().scenes ?? [])) {
        const tokens = Array.from<any>(scene.tokens?.contents ?? scene.tokens ?? []).filter(
          t => t.actorId === actor.id
        );
        if (!tokens.length) continue;
        if (placed.length + tokens.length > MAX_PLACED_TOKENS) {
          throw new Error(`More than ${MAX_PLACED_TOKENS} placed tokens; update fewer at a time`);
        }
        await scene.updateEmbeddedDocuments(
          'Token',
          tokens.map(t => ({ _id: t.id, 'texture.src': tokenImage }))
        );
        for (const t of tokens) placed.push({ scene: scene.name, token: t.id });
      }
    }
    return {
      actor: { id: actor.id, name: actor.name },
      img: actor.img,
      ...(tokenImage ? { prototypeToken: actor.prototypeToken?.texture?.src ?? tokenImage } : {}),
      ...(options.updatePlacedTokens ? { placedTokensUpdated: placed } : {}),
    };
  }

  async addJournalImage(options: AddJournalImageOptions): Promise<Record<string, any>> {
    requireWrite('createJournal', options);
    const entry = findByNameOrId(g().journal, String(options.journal ?? ''), 'Journal');
    const image = await checkedImage(options.image);
    const pages: any[] = Array.from(entry.pages?.contents ?? entry.pages ?? []);
    const lastSort = pages.reduce((max, p) => Math.max(max, Number(p.sort) || 0), 0);
    const fileName = decodeURIComponent(image.split('/').pop() ?? 'Image').replace(/\.[^.]+$/, '');
    const caption = options.caption?.trim();
    const pageName = options.pageName?.trim() || caption || fileName;
    const [page] = await entry.createEmbeddedDocuments('JournalEntryPage', [
      {
        name: pageName,
        type: 'image',
        src: image,
        ...(caption ? { image: { caption } } : {}),
        title: { show: options.showTitle ?? false, level: 1 },
        sort: lastSort + 100000,
      },
    ]);
    if (!page) throw new Error('Foundry did not create the page');
    return {
      journal: { id: entry.id, name: entry.name },
      page: { id: page.id, name: page.name, src: page.src, caption: page.image?.caption ?? null },
    };
  }

  async setItemImage(options: SetItemImageOptions): Promise<Record<string, any>> {
    requireWrite('setDocumentImage', options);
    const image = await checkedImage(options.image);
    const owner = options.actor ? findByNameOrId(g().actors, String(options.actor), 'Actor') : null;
    const item = findByNameOrId(
      owner ? owner.items : g().items,
      String(options.item ?? ''),
      'Item'
    );
    await item.update({ img: image });
    return {
      item: { id: item.id, name: item.name },
      ...(owner ? { actor: { id: owner.id, name: owner.name } } : {}),
      img: item.img,
    };
  }
}
