/**
 * Unattended GM browsers (no GPU) draw the canvas in software, which blocks the main thread
 * for over a second per event and makes every bridge query slow. The core "noCanvas" client
 * setting fixes that, but it lives in that browser's local storage, which an operator may not
 * be able to reach. This lets a GM name such users in a world setting; when one of them loads
 * the world, the bridge turns noCanvas on in that browser and reloads once.
 */

/** Parse the comma-separated list of user names (trimmed, case-insensitive, blanks dropped). */
export function parseUserList(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map(name => name.trim().toLowerCase())
    .filter(Boolean);
}

/** Whether this client should switch noCanvas on and reload. */
export function shouldDisableCanvas(options: {
  userName: string | undefined;
  userList: unknown;
  noCanvas: boolean;
  alreadyTried: boolean;
}): boolean {
  if (options.noCanvas || options.alreadyTried || !options.userName) return false;
  return parseUserList(options.userList).includes(options.userName.trim().toLowerCase());
}

const RELOAD_GUARD_KEY = 'foundry-mcp-bridge.noCanvasReloaded';

/**
 * Apply the world setting to this client. Returns true when it triggered a reload. A
 * sessionStorage guard stops a reload loop if the setting cannot be saved for any reason.
 */
export async function applyHeadlessCanvasSetting(moduleId: string): Promise<boolean> {
  const g: any = (globalThis as any).game;
  let alreadyTried = false;
  try {
    alreadyTried = sessionStorage.getItem(RELOAD_GUARD_KEY) === '1';
  } catch {
    alreadyTried = false;
  }
  const disable = shouldDisableCanvas({
    userName: g?.user?.name,
    userList: g?.settings?.get(moduleId, 'noCanvasUsers'),
    noCanvas: !!g?.settings?.get('core', 'noCanvas'),
    alreadyTried,
  });
  if (!disable) return false;

  try {
    sessionStorage.setItem(RELOAD_GUARD_KEY, '1');
  } catch {
    // Without sessionStorage there is no loop guard; still try once.
  }
  await g.settings.set('core', 'noCanvas', true);
  console.log(`[${moduleId}] Canvas disabled for unattended user "${g.user.name}"; reloading`);
  (globalThis as any).location?.reload();
  return true;
}
