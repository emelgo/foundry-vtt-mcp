import { ERROR_MESSAGES } from './constants.js';
import { permissionManager } from './permissions.js';
import { currentScene } from './data-access.js';

/**
 * Scene and ambience for an AI GM: darkness and lights, doors, the world clock and roll
 * tables. Everything works on documents, so it does not need a canvas.
 */

const DOOR_STATE_NAMES = ['closed', 'open', 'locked'] as const;
export type DoorState = (typeof DOOR_STATE_NAMES)[number];
/** Most lights or doors listed per call. */
const MAX_LISTED = 100;

const g = (): any => (globalThis as any).game;

function requireWrite(operation: string, data: unknown): void {
  const check = permissionManager.checkWritePermission(operation);
  if (!check.allowed) throw new Error(`${ERROR_MESSAGES.ACCESS_DENIED}: ${check.reason}`);
  permissionManager.auditPermissionCheck(operation, check, data);
}

function sceneOrThrow(): any {
  const scene = currentScene();
  if (!scene) throw new Error('No active scene');
  return scene;
}

function tagsOf(doc: any): string[] {
  const tags = doc?.flags?.tagger?.tags;
  if (Array.isArray(tags)) return tags.map(String);
  if (typeof tags === 'string' && tags)
    return tags
      .split(',')
      .map(t => t.trim())
      .filter(Boolean);
  return [];
}

function doorCenter(wall: any): { x: number; y: number } {
  const [x0, y0, x1, y1] = wall.c ?? [0, 0, 0, 0];
  return { x: Math.round((x0 + x1) / 2), y: Math.round((y0 + y1) / 2) };
}

/** The world time and, when Foundry has a calendar, the formatted date. */
export function describeTime(): { worldTime: number; date?: string } {
  const time: any = g()?.time;
  const worldTime = Number(time?.worldTime ?? 0);
  let date: string | undefined;
  try {
    const formatted = time?.calendar?.format?.(worldTime);
    if (typeof formatted === 'string' && formatted) date = formatted;
  } catch {
    date = undefined;
  }
  return { worldTime, ...(date ? { date } : {}) };
}

export class SceneEnvironment {
  /** Darkness, global light, lights, doors and the world time on the current scene. */
  getSceneEnvironment(): Record<string, any> {
    const scene = sceneOrThrow();
    const lights: any[] = Array.from(scene.lights?.contents ?? scene.lights ?? []);
    const walls: any[] = Array.from(scene.walls?.contents ?? scene.walls ?? []);
    const doors = walls.filter(w => Number(w.door) > 0);
    return {
      scene: { id: scene.id, name: scene.name },
      darkness: Number(scene.environment?.darknessLevel ?? scene.darkness ?? 0),
      globalLight: !!(scene.environment?.globalLight?.enabled ?? scene.globalLight),
      lights: lights.slice(0, MAX_LISTED).map(l => ({
        id: l.id,
        x: Math.round(l.x),
        y: Math.round(l.y),
        on: !l.hidden,
        bright: Number(l.config?.bright ?? 0),
        dim: Number(l.config?.dim ?? 0),
        ...(tagsOf(l).length ? { tags: tagsOf(l) } : {}),
      })),
      lightCount: lights.length,
      doors: doors.slice(0, MAX_LISTED).map(w => ({
        id: w.id,
        state: DOOR_STATE_NAMES[Number(w.ds)] ?? 'closed',
        secret: Number(w.door) === 2,
        ...doorCenter(w),
        ...(tagsOf(w).length ? { tags: tagsOf(w) } : {}),
      })),
      doorCount: doors.length,
      time: describeTime(),
    };
  }

  /**
   * Set the scene darkness and/or global light, and switch lights on or off: by id, all of
   * them, or those with a Tagger tag.
   */
  async setSceneLighting(options: {
    darkness?: number;
    globalLight?: boolean;
    lights?: string[] | 'all';
    tag?: string;
    on?: boolean;
  }): Promise<Record<string, any>> {
    requireWrite('modifyScene', options);
    const scene = sceneOrThrow();
    const sceneUpdate: Record<string, any> = {};
    if (options.darkness !== undefined) {
      const d = Number(options.darkness);
      if (!Number.isFinite(d) || d < 0 || d > 1)
        throw new Error('darkness must be between 0 and 1');
      sceneUpdate['environment.darknessLevel'] = d;
    }
    if (options.globalLight !== undefined) {
      sceneUpdate['environment.globalLight.enabled'] = !!options.globalLight;
    }

    let changed = 0;
    if (options.lights !== undefined || options.tag) {
      if (typeof options.on !== 'boolean')
        throw new Error('on (true/false) is required to switch lights');
      const all: any[] = Array.from(scene.lights?.contents ?? scene.lights ?? []);
      let targets: any[];
      if (options.tag) {
        targets = all.filter(l => tagsOf(l).includes(options.tag!));
        if (!targets.length) throw new Error(`No light has the tag "${options.tag}"`);
      } else if (options.lights === 'all') {
        targets = all;
      } else {
        targets = (options.lights as string[]).map(id => {
          const light = all.find(l => l.id === id);
          if (!light) throw new Error(`Light not found: ${id}`);
          return light;
        });
      }
      const updates = targets
        .filter(l => !l.hidden !== options.on)
        .map(l => ({ _id: l.id, hidden: !options.on }));
      if (updates.length) await scene.updateEmbeddedDocuments('AmbientLight', updates);
      changed = updates.length;
    }

    if (!Object.keys(sceneUpdate).length && options.lights === undefined && !options.tag) {
      throw new Error('Nothing to change: pass darkness, globalLight, lights or tag');
    }
    if (Object.keys(sceneUpdate).length) await scene.update(sceneUpdate);
    return {
      darkness: Number(scene.environment?.darknessLevel ?? 0),
      globalLight: !!scene.environment?.globalLight?.enabled,
      lightsChanged: changed,
    };
  }

  /** Open, close or lock doors (by id, or all doors on the scene). */
  async manageDoors(options: {
    doors: string[] | 'all';
    state: DoorState;
  }): Promise<Record<string, any>> {
    requireWrite('modifyScene', options);
    const scene = sceneOrThrow();
    const stateIndex = DOOR_STATE_NAMES.indexOf(options.state);
    if (stateIndex < 0) throw new Error(`state must be one of ${DOOR_STATE_NAMES.join(', ')}`);
    const walls: any[] = Array.from(scene.walls?.contents ?? scene.walls ?? []);
    const doors = walls.filter(w => Number(w.door) > 0);
    const targets =
      options.doors === 'all'
        ? doors
        : options.doors.map(id => {
            const door = doors.find(w => w.id === id);
            if (!door) throw new Error(`Door not found: ${id}`);
            return door;
          });
    const updates = targets
      .filter(w => Number(w.ds) !== stateIndex)
      .map(w => ({ _id: w.id, ds: stateIndex }));
    if (updates.length) await scene.updateEmbeddedDocuments('Wall', updates);
    return { state: options.state, changed: updates.length, doors: targets.map(w => w.id) };
  }

  /** Move the world clock forward (calendar modules and SmallTime follow it). */
  async advanceTime(options: {
    seconds?: number;
    minutes?: number;
    hours?: number;
    days?: number;
  }): Promise<Record<string, any>> {
    requireWrite('advanceTime', options);
    const seconds =
      Number(options.seconds ?? 0) +
      Number(options.minutes ?? 0) * 60 +
      Number(options.hours ?? 0) * 3600 +
      Number(options.days ?? 0) * 86400;
    if (!Number.isFinite(seconds) || seconds <= 0)
      throw new Error('Pass a positive amount of time');
    if (seconds > 366 * 86400) throw new Error('At most a year at a time');
    const before = describeTime();
    await g().time.advance(seconds);
    return { advancedSeconds: seconds, before, after: describeTime() };
  }

  /** Draw from a roll table and post the result with the requested visibility. */
  async drawRollTable(options: {
    table: string;
    visibility?: 'public' | 'gm' | 'blind' | 'self';
  }): Promise<Record<string, any>> {
    requireWrite('createChatMessage', options);
    const game = g();
    const id = options.table;
    const table =
      game.tables?.get?.(id) ??
      game.tables?.find?.((t: any) => t.name === id) ??
      game.tables?.find?.((t: any) => t.name?.toLowerCase() === String(id).toLowerCase());
    if (!table) throw new Error(`Roll table not found: ${id}`);
    const visibility = options.visibility ?? 'public';
    const legacy: Record<string, string> = {
      public: 'publicroll',
      gm: 'gmroll',
      blind: 'blindroll',
      self: 'selfroll',
    };
    const hasMessageModes = !!(globalThis as any).CONFIG?.ChatMessage?.modes;
    const drawn = await table.draw(
      hasMessageModes ? { messageMode: visibility } : { rollMode: legacy[visibility] }
    );
    return {
      table: table.name,
      roll: drawn?.roll ? { formula: drawn.roll.formula, total: drawn.roll.total } : null,
      results: Array.from(drawn?.results ?? []).map((r: any) => ({
        text: r.name ?? r.description ?? r.text ?? '',
        ...(r.documentUuid ? { uuid: r.documentUuid } : {}),
      })),
      visibility,
    };
  }
}
