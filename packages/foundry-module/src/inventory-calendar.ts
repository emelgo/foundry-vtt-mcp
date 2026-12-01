import { ERROR_MESSAGES } from './constants.js';
import { permissionManager } from './permissions.js';
import { currentScene } from './data-access.js';

/**
 * Inventory and calendar for an AI GM that assists the human GM:
 * - transferItem: move an item (or part of a stack) and coins between actors or scene tokens
 *   (for example after a successful theft or a trade). Works on documents, no canvas needed.
 * - manageCalendar: read the date, set the date, and load a custom calendar into Mini Calendar
 *   (wgtgm-mini-calendar), which keeps it in its own world settings.
 */

const g = (): any => (globalThis as any).game;
const MINI_CALENDAR = 'wgtgm-mini-calendar';
const COINS = ['pp', 'gp', 'ep', 'sp', 'cp'] as const;
/** Mini Calendar keys that core CalendarData rejects; it validates without them, as Mini Calendar does. */
const MINI_CALENDAR_EXTRAS = ['moons', 'weather', 'sun', 'notes'];

function requireWrite(operation: string, data: unknown): void {
  const check = permissionManager.checkWritePermission(operation);
  if (!check.allowed) throw new Error(`${ERROR_MESSAGES.ACCESS_DENIED}: ${check.reason}`);
  permissionManager.auditPermissionCheck(operation, check, data);
}

/** A world actor (id or exact name, then case-insensitive name) or a token of the current scene (id or name). */
export function resolveActor(identifier: string): any {
  const game = g();
  const id = String(identifier ?? '').trim();
  if (!id) return undefined;
  const scene = currentScene();
  const tokens: any[] = Array.from(scene?.tokens ?? []);
  const byToken =
    tokens.find(t => t.id === id) ??
    tokens.find(t => t.name === id) ??
    tokens.find(t => t.name?.toLowerCase() === id.toLowerCase());
  // A token on the current scene wins: an unlinked NPC token has its own inventory.
  if (byToken?.actor) return byToken.actor;
  return (
    game.actors?.get?.(id) ??
    game.actors?.getName?.(id) ??
    Array.from(game.actors ?? []).find((a: any) => a.name?.toLowerCase() === id.toLowerCase())
  );
}

function findItem(actor: any, identifier: string): any {
  const items: any[] = Array.from(actor.items ?? []);
  const id = String(identifier).trim();
  return (
    items.find(i => i.id === id) ??
    items.find(i => i.name === id) ??
    items.find(i => i.name?.toLowerCase() === id.toLowerCase()) ??
    items.find(i => i.name?.toLowerCase().includes(id.toLowerCase()))
  );
}

/** Types that are not physical objects: features, spells, classes… cannot be handed over. */
const PHYSICAL = new Set([
  'weapon',
  'equipment',
  'consumable',
  'tool',
  'loot',
  'container',
  'backpack',
]);

export class InventoryCalendar {
  /** Move an item (or some of a stack) and/or coins from one actor or token to another. */
  async transferItem(options: {
    from: string;
    to: string;
    item?: string;
    quantity?: number;
    currency?: Partial<Record<(typeof COINS)[number], number>>;
  }): Promise<Record<string, any>> {
    requireWrite('transferItem', options);
    const source = resolveActor(options.from);
    if (!source) throw new Error(`Actor or token not found: ${options.from}`);
    const target = resolveActor(options.to);
    if (!target) throw new Error(`Actor or token not found: ${options.to}`);
    if (source === target || (source.uuid && source.uuid === target.uuid))
      throw new Error('Source and target are the same actor');
    if (!options.item && !options.currency) throw new Error('Pass item and/or currency');

    const result: Record<string, any> = { from: source.name, to: target.name };

    if (options.item) {
      const item = findItem(source, options.item);
      if (!item) throw new Error(`${source.name} has no item matching "${options.item}"`);
      if (!PHYSICAL.has(item.type))
        throw new Error(`"${item.name}" is a ${item.type}, not a physical object`);
      if (item.type === 'weapon' && item.system?.type?.value === 'natural')
        throw new Error(`"${item.name}" is a natural weapon, it cannot be taken`);
      const owned = Number(item.system?.quantity ?? 1) || 1;
      const qty = Math.floor(Number(options.quantity ?? 1));
      if (!(qty >= 1)) throw new Error('quantity must be 1 or more');
      if (qty > owned) throw new Error(`${source.name} only has ${owned} × ${item.name}`);

      const data = item.toObject();
      delete data._id;
      data.system = { ...data.system, quantity: qty, equipped: false };
      if ('attuned' in (data.system ?? {})) data.system.attuned = false;
      if (data.system?.container) data.system.container = null;

      // Stack onto an identical item the target already has (same name, type and origin).
      const origin = item._stats?.compendiumSource ?? null;
      const same = Array.from(target.items ?? []).find(
        (i: any) =>
          i.type === item.type &&
          i.name === item.name &&
          (i._stats?.compendiumSource ?? null) === origin &&
          typeof i.system?.quantity === 'number'
      ) as any;
      let received: any;
      if (same) {
        await same.update({ 'system.quantity': Number(same.system.quantity) + qty });
        received = same;
      } else {
        [received] = await target.createEmbeddedDocuments('Item', [data]);
      }
      if (qty >= owned) await item.delete();
      else await item.update({ 'system.quantity': owned - qty });
      result.item = {
        name: item.name,
        quantity: qty,
        targetItemId: received?.id ?? null,
        stacked: !!same,
      };
    }

    if (options.currency) {
      const moved: Record<string, number> = {};
      const from: Record<string, number> = { ...(source.system?.currency ?? {}) };
      const to: Record<string, number> = { ...(target.system?.currency ?? {}) };
      for (const coin of COINS) {
        const n = Math.floor(Number(options.currency[coin] ?? 0));
        if (!n) continue;
        if (n < 0) throw new Error(`currency.${coin} must be positive`);
        if ((from[coin] ?? 0) < n)
          throw new Error(`${source.name} only has ${from[coin] ?? 0} ${coin}`);
        from[coin] = (from[coin] ?? 0) - n;
        to[coin] = (to[coin] ?? 0) + n;
        moved[coin] = n;
      }
      if (Object.keys(moved).length) {
        await source.update({ 'system.currency': from });
        await target.update({ 'system.currency': to });
      }
      result.currency = moved;
    }
    return result;
  }

  /** Calendar: get the date, set the date, or load a custom calendar into Mini Calendar. */
  async manageCalendar(options: {
    action: 'get' | 'set-date' | 'set-calendar';
    date?: { year?: number; month?: number; day?: number; hour?: number; minute?: number };
    calendar?: Record<string, any>;
  }): Promise<Record<string, any>> {
    const game = g();
    const mini = game.modules?.get?.(MINI_CALENDAR);
    const miniActive = !!mini?.active;
    /**
     * Some calendar classes (Mini Calendar's) return absolute years from timeToComponents; core
     * CalendarData returns years counted from yearZero. Detect it instead of assuming.
     */
    const yearOffset = (cal: any): number => {
      const zero = Number(cal?.years?.yearZero ?? 0);
      if (!zero) return 0;
      const atZero = safe(() => cal.timeToComponents(0)?.year);
      return atZero === zero ? 0 : zero;
    };
    const describe = () => {
      const cal = game.time?.calendar;
      const c = game.time?.components ?? cal?.timeToComponents?.(game.time.worldTime);
      const months = cal?.months?.values ?? [];
      const month = c ? months[c.month] : undefined;
      return {
        worldTime: game.time?.worldTime,
        calendar: cal?.name ?? null,
        date: c
          ? {
              year: c.year + yearOffset(cal),
              month: c.month + 1,
              monthName: month?.name ? (game.i18n?.localize?.(month.name) ?? month.name) : null,
              day: (c.dayOfMonth ?? 0) + 1,
              hour: c.hour,
              minute: c.minute,
            }
          : null,
        formatted: cal?.format ? safe(() => cal.format(game.time.worldTime)) : null,
        miniCalendar: miniActive
          ? { active: true, source: safe(() => game.settings.get(MINI_CALENDAR, 'calendarSource')) }
          : { active: false },
      };
    };

    if (options.action === 'get') return describe();

    if (options.action === 'set-date') {
      requireWrite('advanceTime', options);
      const cal = game.time?.calendar;
      if (!cal?.timeToComponents) throw new Error('This Foundry version has no calendar API');
      const d = options.date ?? {};
      // Move the clock by the difference between the current and the requested date. Calendar
      // classes disagree on what componentsToTime expects (day of year vs month + day), so this
      // only reads the current date and counts days with the calendar's own month lengths.
      const before = describe();
      const cur = before.date;
      if (!cur) throw new Error('Could not read the current date');
      const months = cal.months?.values ?? [];
      const target = {
        year: d.year ?? cur.year,
        month: d.month ?? cur.month,
        day: d.day ?? cur.day,
        hour: d.hour ?? cur.hour,
        minute: d.minute ?? cur.minute,
      };
      if (!months[target.month - 1]) throw new Error(`Month must be 1-${months.length}`);
      const leapTarget =
        !!cal.years?.leapYear && !!safe(() => cal.isLeapYear(target.year - yearOffset(cal)));
      const tm = months[target.month - 1];
      const length = Number(leapTarget && tm?.leapDays != null ? tm.leapDays : (tm?.days ?? 0));
      if (length && (target.day < 1 || target.day > length))
        throw new Error(`Day must be 1-${length} in that month`);
      // Leap years: ask the calendar itself (its isLeapYear works on years counted from yearZero).
      const offset = yearOffset(cal);
      const isLeap = (displayYear: number): boolean =>
        !!cal.years?.leapYear && !!safe(() => cal.isLeapYear(displayYear - offset));
      const monthDays = (m: any, leap: boolean) =>
        Number(leap && m.leapDays != null ? m.leapDays : (m.days ?? 0));
      const yearDays = (displayYear: number) => {
        const leap = isLeap(displayYear);
        return months.reduce((n: number, m: any) => n + monthDays(m, leap), 0);
      };
      if (Math.abs(target.year - cur.year) > 100000) throw new Error('Year too far away');
      const dayOfYear = (t: { year: number; month: number; day: number }) => {
        const leap = isLeap(t.year);
        return (
          months.slice(0, t.month - 1).reduce((n: number, m: any) => n + monthDays(m, leap), 0) +
          (t.day - 1)
        );
      };
      let dayDelta = dayOfYear(target) - dayOfYear(cur);
      for (let y = Math.min(cur.year, target.year); y < Math.max(cur.year, target.year); y++)
        dayDelta += (target.year > cur.year ? 1 : -1) * yearDays(y);
      const minutesPerHour = Number(cal.days?.minutesPerHour ?? 60);
      const secondsPerMinute = Number(cal.days?.secondsPerMinute ?? 60);
      const secondsPerDay = Number(cal.days?.hoursPerDay ?? 24) * minutesPerHour * secondsPerMinute;
      const delta =
        dayDelta * secondsPerDay +
        (target.hour - cur.hour) * minutesPerHour * secondsPerMinute +
        (target.minute - cur.minute) * secondsPerMinute;
      const now = Number(game.time.worldTime ?? 0);
      const seconds = now + delta - (now % secondsPerMinute);
      if (typeof game.time.set === 'function') await game.time.set(seconds);
      else await game.time.advance(seconds - now);
      return { before: before.date, after: describe() };
    }

    if (options.action === 'set-calendar') {
      requireWrite('manageCalendar', { name: options.calendar?.name });
      if (!miniActive)
        throw new Error('Mini Calendar (wgtgm-mini-calendar) is not active in this world');
      const data = options.calendar;
      if (!data || typeof data !== 'object' || !data.name)
        throw new Error('calendar must be an object with a name');
      const check = JSON.parse(JSON.stringify(data));
      for (const k of MINI_CALENDAR_EXTRAS) delete check[k];
      const CalendarData = (globalThis as any).foundry?.data?.CalendarData;
      if (CalendarData) new CalendarData(check); // throws a readable validation error
      const key = String(data.name)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const saved = { ...(safe(() => game.settings.get(MINI_CALENDAR, 'savedCalendars')) ?? {}) };
      saved[key] = data;
      await game.settings.set(MINI_CALENDAR, 'savedCalendars', saved);
      await game.settings.set(MINI_CALENDAR, 'calendarConfiguration', data);
      await game.settings.set(MINI_CALENDAR, 'calendarSource', key);
      // Preset notes (holidays…): Mini Calendar imports them with its own configuration form.
      let notesImported = 0;
      if (Array.isArray(data.notes) && data.notes.length) {
        const menu = game.settings.menus?.get?.(`${MINI_CALENDAR}.calendarConfigMenu`);
        const App = menu?.type;
        if (App?.prototype?._importPresetEvents) {
          await App.prototype._importPresetEvents.call(new App(), data.notes);
          notesImported = data.notes.length;
        }
      }
      return {
        saved: key,
        name: data.name,
        months: (data.months?.values ?? []).length,
        notesImported,
        reloadRequired: true,
        note: 'Mini Calendar applies a new calendar after a reload of each client (F5).',
      };
    }

    throw new Error(`Unknown action: ${String((options as any).action)}`);
  }
}

function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}
