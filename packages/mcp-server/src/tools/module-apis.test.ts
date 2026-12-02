import { describe, expect, it } from 'vitest';
import { CallModuleApiSchema, FateforgeRulesSchema, ManageDocumentsSchema, ModuleApiTools, PlutoniumImportSchema } from './module-apis.js';

describe('module-apis schemas', () => {
  it('call-module-api needs module and method', () => {
    expect(() => CallModuleApiSchema.parse({ module: 'item-piles' })).toThrow();
    expect(CallModuleApiSchema.parse({ module: 'item-piles', method: 'addItems', args: [{ $uuid: 'Actor.x' }, []] }).method).toBe('addItems');
  });
  it('manage-documents checks the fields each action needs', () => {
    expect(() => ManageDocumentsSchema.parse({ action: 'delete' })).toThrow();
    expect(() => ManageDocumentsSchema.parse({ action: 'create', documentName: 'Note' })).toThrow();
    expect(ManageDocumentsSchema.parse({ action: 'create', documentName: 'Note', parent: 'Scene.a', data: { x: 1 } }).parent).toBe('Scene.a');
    expect(ManageDocumentsSchema.parse({ action: 'list', documentName: 'Actor', filter: 'gob' }).filter).toBe('gob');
  });
  it('fateforge-rules and plutonium-import validate actions and types', () => {
    expect(() => FateforgeRulesSchema.parse({ action: 'explode' })).toThrow();
    expect(FateforgeRulesSchema.parse({ action: 'horror', actors: ['A'], cd: 20 }).cd).toBe(20);
    expect(() => PlutoniumImportSchema.parse({ type: 'vehicle', name: 'Ship' })).toThrow();
  });
  it('defines five tools', () => {
    const t = new ModuleApiTools({ foundryClient: {} as any, logger: { child: () => ({}) } as any });
    expect(t.getToolDefinitions().map(d => d.name)).toEqual(['list-module-apis', 'call-module-api', 'manage-documents', 'fateforge-rules', 'plutonium-import']);
  });
});
