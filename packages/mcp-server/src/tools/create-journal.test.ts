import { describe, expect, it, vi } from 'vitest';
import { CreateJournalSchema, QuestCreationTools } from './quest-creation.js';

function makeTools(result: unknown = { id: 'j1', name: 'Lore', pages: [] }) {
  const query = vi.fn(async () => result);
  const logger: any = {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    child: () => logger,
  };
  return { tools: new QuestCreationTools({ foundryClient: { query } as any, logger }), query };
}

describe('create-journal', () => {
  it('is advertised with name required and HTML/Markdown pages', () => {
    const def = makeTools()
      .tools.getToolDefinitions()
      .find(d => d.name === 'create-journal')!;
    expect(def.inputSchema.required).toEqual(['name']);
    const props = def.inputSchema.properties as any;
    expect(props.pages.items.properties.format.enum).toEqual(['html', 'markdown']);
    expect(props.ownership.enum).toEqual(['none', 'limited', 'observer', 'owner']);
  });

  it('forwards validated arguments to the createJournal query', async () => {
    const { tools, query } = makeTools();
    const res = await tools.handleCreateJournal({
      name: ' Lore ',
      folder: 'Mundo',
      pages: [{ content: '# Hola', format: 'markdown' }],
    });
    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.createJournal', {
      name: 'Lore',
      folder: 'Mundo',
      pages: [{ content: '# Hola', format: 'markdown' }],
    });
    expect(res).toMatchObject({ success: true, id: 'j1' });
  });

  it('rejects bad input before reaching Foundry', () => {
    expect(() => CreateJournalSchema.parse({ name: '' })).toThrow();
    expect(() => CreateJournalSchema.parse({ name: 'x', ownership: 'all' })).toThrow();
    expect(() =>
      CreateJournalSchema.parse({
        name: 'x',
        pages: Array.from({ length: 51 }, () => ({ content: 'a' })),
      })
    ).toThrow();
  });
});
