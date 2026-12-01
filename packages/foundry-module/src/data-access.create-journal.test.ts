import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FoundryDataAccess } from './data-access.js';

function setup(options: { allowWrite?: boolean; folders?: any[]; showdown?: boolean } = {}) {
  const create = vi.fn(async (data: any) => ({
    id: 'j1',
    name: data.name,
    pages: {
      contents: (data.pages ?? []).map((p: any, i: number) => ({
        id: `p${i}`,
        name: p.name,
        text: p.text,
      })),
    },
  }));
  const folderCreate = vi.fn(async (data: any) => ({ id: 'f-new', ...data }));
  vi.stubGlobal('Hooks', { on: vi.fn(), callAll: vi.fn() });
  vi.stubGlobal('game', {
    ready: true,
    world: { id: 'w' },
    user: { id: 'gm', name: 'GM', isGM: true },
    settings: {
      get: (_m: string, key: string) =>
        key === 'allowWriteOperations' ? (options.allowWrite ?? true) : undefined,
    },
    folders: options.folders ?? [],
  });
  vi.stubGlobal('JournalEntry', { create });
  vi.stubGlobal('Folder', { create: folderCreate });
  vi.stubGlobal('CONST', {
    DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
    JOURNAL_ENTRY_PAGE_FORMATS: { HTML: 1, MARKDOWN: 2 },
    SHOWDOWN_OPTIONS: {},
  });
  if (options.showdown !== false) {
    vi.stubGlobal('showdown', {
      Converter: class {
        makeHtml(md: string) {
          return `<h1>${md.replace(/^# /, '')}</h1>`;
        }
      },
    });
  }
  return { access: new FoundryDataAccess(), create, folderCreate };
}

describe('FoundryDataAccess.createJournal', () => {
  beforeEach(() => vi.spyOn(console, 'log').mockImplementation(() => undefined));
  afterEach(() => vi.unstubAllGlobals());

  it('creates a GM-only journal with HTML pages and no folder by default', async () => {
    const { access, create, folderCreate } = setup();

    const result = await access.createJournal({
      name: 'Historia de Hielo',
      pages: [{ name: 'Origen', content: '<p>Hace mil años…</p>' }],
    });

    const [data] = create.mock.calls[0];
    expect(data).toEqual({
      name: 'Historia de Hielo',
      ownership: { default: 0 },
      pages: [
        { type: 'text', name: 'Origen', text: { format: 1, content: '<p>Hace mil años…</p>' } },
      ],
    });
    expect(folderCreate).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 'j1',
      folder: null,
      ownership: 'none',
      pages: [{ name: 'Origen', format: 'html' }],
    });
  });

  it('converts Markdown to HTML so the page does not render empty, keeping the source', async () => {
    const { access, create } = setup();

    await access.createJournal({
      name: 'Notas',
      pages: [{ content: '# Taberna', format: 'markdown' }],
    });

    const page = create.mock.calls[0][0].pages[0];
    expect(page.text).toEqual({ format: 2, markdown: '# Taberna', content: '<h1>Taberna</h1>' });
    expect(page.name).toBe('Notas 1');
  });

  it('reuses an existing folder by exact name, or creates it', async () => {
    const existing = setup({ folders: [{ id: 'f1', name: 'Lore', type: 'JournalEntry' }] });
    await existing.access.createJournal({ name: 'A', folder: 'Lore' });
    expect(existing.create.mock.calls[0][0].folder).toBe('f1');
    expect(existing.folderCreate).not.toHaveBeenCalled();
    vi.unstubAllGlobals();

    const fresh = setup();
    const result = await fresh.access.createJournal({ name: 'B', folder: 'PNJ' });
    expect(fresh.folderCreate).toHaveBeenCalledOnce();
    expect(fresh.create.mock.calls[0][0].folder).toBe('f-new');
    expect(result.folder).toBe('PNJ');
  });

  it('maps ownership to the core levels', async () => {
    const { access, create } = setup();
    await access.createJournal({ name: 'Carta', ownership: 'observer' });
    expect(create.mock.calls[0][0].ownership).toEqual({ default: 2 });
  });

  it('allows a blank journal with no pages', async () => {
    const { access, create } = setup();
    await access.createJournal({ name: 'Vacío' });
    expect(create.mock.calls[0][0].pages).toEqual([]);
  });

  it('refuses when write operations are disabled', async () => {
    const { access, create } = setup({ allowWrite: false });
    await expect(access.createJournal({ name: 'X' })).rejects.toThrow(/disabled/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a missing name, a page without content and more than 50 pages', async () => {
    const { access, create } = setup();
    await expect(access.createJournal({ name: '  ' })).rejects.toThrow(/name/);
    await expect(access.createJournal({ name: 'X', pages: [{} as any] })).rejects.toThrow(
      /content/
    );
    await expect(
      access.createJournal({
        name: 'X',
        pages: Array.from({ length: 51 }, () => ({ content: 'a' })),
      })
    ).rejects.toThrow(/50/);
    expect(create).not.toHaveBeenCalled();
  });
});
