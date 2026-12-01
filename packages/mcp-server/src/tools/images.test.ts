import { describe, expect, it, vi } from 'vitest';
import {
  ImageTools,
  CreateSceneFromImageSchema,
  SetActorImageSchema,
  dataImagePathProblem,
} from './images.js';
import { MapGenerationTools, MAP_GENERATION_UNAVAILABLE } from './map-generation.js';

const logger: any = {
  info: vi.fn(),
  debug: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  child: () => logger,
};

describe('dataImagePathProblem', () => {
  it('accepts images inside worlds/ and assets/', () => {
    expect(dataImagePathProblem('worlds/mundo/mapas/cripta.png')).toBeNull();
    expect(dataImagePathProblem('worlds/mundo/retratos/Ana%20la%20Roja.webp')).toBeNull();
    expect(dataImagePathProblem('assets/tokens/lobo.JPG')).toBeNull();
  });

  it.each([
    ['https://example.com/a.png', /external/],
    ['data:image/png;base64,AAAA', /external/],
    ['//example.com/a.png', /external/],
    ['/worlds/mundo/a.png', /relative/],
    ['worlds/mundo/../otro/a.png', /\.\./],
    ['worlds/mundo/%2E%2E/otro/a.png', /\.\./],
    ['worlds/mundo/a%2F..%2Fb.png', /\.\./],
    ['worlds\\mundo\\a.png', /invalid/],
    ['modules/foundry-mcp-bridge/a.png', /inside/],
    ['systems/dnd5e/icons/a.png', /inside/],
    ['worlds/mundo/a.png?x=1', /query/],
    ['worlds/mundo/notas.html', /not an image/],
    ['worlds/mundo/%ZZ.png', /encoding/],
  ])('rejects %s', (path, reason) => {
    expect(dataImagePathProblem(path)).toMatch(reason);
  });
});

describe('image tools', () => {
  it('advertises the four tools and forwards validated calls', async () => {
    const query = vi.fn(async () => ({ id: 'x' }));
    const tools = new ImageTools({ foundryClient: { query } as any, logger });
    expect(tools.getToolDefinitions().map(d => d.name)).toEqual([
      'create-scene-from-image',
      'set-actor-image',
      'add-journal-image',
      'set-item-image',
    ]);
    await tools.handleCreateSceneFromImage({
      name: ' Cripta ',
      image: 'worlds/mundo/mapas/cripta.png',
    });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.createSceneFromImage', {
      name: 'Cripta',
      image: 'worlds/mundo/mapas/cripta.png',
    });
    await tools.handleAddJournalImage({
      journal: 'Misión',
      image: 'worlds/mundo/ilustraciones/puente.png',
      caption: 'El puente',
    });
    expect(query).toHaveBeenLastCalledWith('foundry-mcp-bridge.addJournalImage', {
      journal: 'Misión',
      image: 'worlds/mundo/ilustraciones/puente.png',
      caption: 'El puente',
    });
  });

  it('rejects bad paths before reaching Foundry', async () => {
    const query = vi.fn();
    const tools = new ImageTools({ foundryClient: { query } as any, logger });
    await expect(
      tools.handleSetActorImage({ actor: 'Ana', image: 'https://x.test/a.png' })
    ).rejects.toThrow(/external/);
    await expect(
      tools.handleSetItemImage({ item: 'Espada', image: 'worlds/m/../../a.png' })
    ).rejects.toThrow(/\.\./);
    expect(query).not.toHaveBeenCalled();
  });

  it('validates scene and actor options', () => {
    expect(() =>
      CreateSceneFromImageSchema.parse({ name: 'x', image: 'assets/a.png', padding: 0.9 })
    ).toThrow();
    expect(() =>
      CreateSceneFromImageSchema.parse({ name: 'x', image: 'assets/a.png', width: 10.5 })
    ).toThrow();
    expect(() =>
      SetActorImageSchema.parse({ actor: 'Ana', image: 'assets/a.png', updatePlacedTokens: true })
    ).toThrow(/tokenImage/);
  });

  it('surfaces Foundry errors', async () => {
    const query = vi.fn(async () => ({ error: 'Actor not found: Zoe' }));
    const tools = new ImageTools({ foundryClient: { query } as any, logger });
    await expect(
      tools.handleSetActorImage({ actor: 'Zoe', image: 'assets/a.png' })
    ).rejects.toThrow(/Actor not found: Zoe/);
  });
});

describe('map generation tools in this fork', () => {
  it('no longer advertises the ComfyUI tools and says map generation is not available', async () => {
    const query = vi.fn();
    const tools = new MapGenerationTools({ foundryClient: { query } as any, logger });
    expect(tools.getToolDefinitions().map(d => d.name)).toEqual(['list-scenes', 'switch-scene']);
    for (const result of [
      await tools.generateMap({ prompt: 'cripta', scene_name: 'Cripta' }),
      await tools.checkMapStatus({ job_id: 'job_1' }),
      await tools.cancelMapJob({ job_id: 'job_1' }),
    ]) {
      expect(result).toBe(MAP_GENERATION_UNAVAILABLE);
    }
    expect(MAP_GENERATION_UNAVAILABLE).toBe(
      'Map generation is not available. Upload the map image to Foundry and use create-scene-from-image.'
    );
    expect(query).not.toHaveBeenCalled();
  });
});
