import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FoundryDataAccess } from './data-access.js';

function setupFoundry(
  options: { polyglot?: boolean; allowWriteOperations?: boolean; noCanvas?: boolean } = {}
) {
  const scene: any = { id: 'scene-1', tokens: new Map() };

  // A placeable Token and its TokenDocument are different objects: only the
  // document has `.parent` (the scene), and only the placeable is drawn on the canvas.
  const tokenDoc: any = { id: 'tok-1', name: 'Wenet', parent: scene };
  const placeable: any = { id: 'tok-1', name: 'Wenet', document: tokenDoc };
  tokenDoc.object = placeable;

  const actor: any = {
    id: 'actor-1',
    name: 'Wenet',
    getActiveTokens: vi.fn(() => [placeable]),
  };
  tokenDoc.actor = actor;
  scene.tokens.set(tokenDoc.id, tokenDoc);

  const actors = Object.assign([actor], {
    get: (id: string) => (id === actor.id ? actor : undefined),
    getName: (name: string) => (name === actor.name ? actor : undefined),
  });

  const create = vi.fn(async (data: any) => ({ id: 'msg-1', ...data }));
  // Mirrors core's ChatMessage.#getSpeakerFromToken: the scene comes from `token.parent`,
  // which a placeable Token does not have.
  const getSpeaker = vi.fn(({ token, actor: speakingActor }: any) =>
    token
      ? { scene: token.parent?.id || null, token: token.id, alias: token.name }
      : { scene: null, actor: speakingActor?.id, alias: speakingActor?.name }
  );
  const broadcast = vi.fn().mockResolvedValue(undefined);
  const callAll = vi.fn();

  vi.stubGlobal('Hooks', { on: vi.fn(), callAll });
  vi.stubGlobal('game', {
    ready: true,
    world: { id: 'world-1' },
    user: { id: 'gm', name: 'Gamemaster' },
    actors,
    scenes: Object.assign([scene], {
      current: options.noCanvas ? undefined : scene,
      active: scene,
    }),
    // Foundry refuses a duplicate user name, but compares names case-sensitively
    // (User._preCreateOperation, v14), so "Taco" and "TaCo" can both exist.
    users: [
      { id: 'gm', name: 'Gamemaster' },
      { id: 'user-2', name: 'Catterick' },
      { id: 'user-alice', name: 'Alice' },
      { id: 'user-taco', name: 'Taco' },
      { id: 'user-taco-2', name: 'TaCo' },
    ],
    settings: {
      get: (_module: string, key: string) =>
        key === 'allowWriteOperations' ? (options.allowWriteOperations ?? true) : undefined,
    },
    modules: {
      get: (id: string) => (id === 'polyglot' && options.polyglot ? { active: true } : undefined),
    },
  });
  vi.stubGlobal(
    'canvas',
    options.noCanvas ? { ready: false } : { ready: true, scene, hud: { bubbles: { broadcast } } }
  );
  vi.stubGlobal('ChatMessage', { create, getSpeaker });
  vi.stubGlobal('CONST', { CHAT_MESSAGE_STYLES: { IC: 2 } });

  return {
    dataAccess: new FoundryDataAccess(),
    create,
    getSpeaker,
    broadcast,
    callAll,
    tokenDoc,
    placeable,
  };
}

describe('FoundryDataAccess.createChatMessage', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('gives a chat-log line a speaker on the current scene, so its bubble can render', async () => {
    const { dataAccess, create, getSpeaker, tokenDoc } = setupFoundry();

    await dataAccess.createChatMessage({
      actorIdentifier: 'Wenet',
      content: 'Sit down.',
      chatLog: true,
    });

    // A placeable here yields scene: null, and core's sayBubble() then skips the bubble.
    expect(getSpeaker.mock.calls[0][0].token).toBe(tokenDoc);
    expect(create.mock.calls[0][0].speaker.scene).toBe('scene-1');
  });

  it('broadcasts a bubble over the placeable token by default, posting no message', async () => {
    const { dataAccess, create, broadcast, placeable } = setupFoundry();

    const result = await dataAccess.createChatMessage({
      actorIdentifier: 'Wenet',
      content: 'Sit down.',
    });

    expect(broadcast).toHaveBeenCalledOnce();
    expect(broadcast.mock.calls[0][0]).toBe(placeable);
    expect(create).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: true, id: null, delivery: 'bubble' });
  });

  it('addresses one specific token by id', async () => {
    const { dataAccess, broadcast, placeable } = setupFoundry();

    await dataAccess.createChatMessage({ tokenId: 'tok-1', content: 'Mind the step.' });

    expect(broadcast.mock.calls[0][0]).toBe(placeable);
  });

  // Core draws a message's bubble only when it is created in the in-character mode, which
  // is what the chat box uses for a line typed as a token (ChatMessage#_preCreate sets
  // chatBubble from messageMode === "ic"; foundry.mjs v14). Polyglot then scrambles that
  // bubble from the message's own language flag.
  it('creates a chat-log line in character, so Foundry draws its bubble as for a typed line', async () => {
    const { dataAccess, create, broadcast } = setupFoundry();

    await dataAccess.createChatMessage({
      actorIdentifier: 'Wenet',
      content: 'Short line.',
      chatLog: true,
    });

    expect(create.mock.calls[0][1]).toEqual({ messageMode: 'ic' });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('creates a whisper outside the in-character mode, so no bubble shows it to the table', async () => {
    const { dataAccess, create } = setupFoundry();

    await dataAccess.createChatMessage({
      actorIdentifier: 'Wenet',
      content: 'Come alone.',
      whisperTo: ['Catterick'],
    });

    expect(create.mock.calls[0][1]?.messageMode).toBeUndefined();
    expect(create.mock.calls[0][1]?.chatBubble).not.toBe(true);
  });

  it('broadcasts a bubble exactly as written, with no padding, so Foundry times it', async () => {
    const { dataAccess, broadcast } = setupFoundry();

    await dataAccess.createChatMessage({ actorIdentifier: 'Wenet', content: 'Mind the step.' });

    expect(broadcast.mock.calls[0][1]).toBe('Mind the step.');
  });

  it('whispers without a bubble, addressed to the resolved user', async () => {
    const { dataAccess, create, broadcast } = setupFoundry();

    const result = await dataAccess.createChatMessage({
      actorIdentifier: 'Wenet',
      content: 'Come alone.',
      whisperTo: ['Catterick'],
    });

    expect(create.mock.calls[0][0].whisper).toEqual(['user-2']);
    expect(broadcast).not.toHaveBeenCalled();
    expect(result).toMatchObject({ delivery: 'whisper', whisperedTo: 1 });
  });

  it('refuses a whisper to nobody rather than posting it publicly', async () => {
    const { dataAccess, create, broadcast } = setupFoundry();

    await expect(
      dataAccess.createChatMessage({
        actorIdentifier: 'Wenet',
        content: 'Come alone.',
        whisperTo: ['NoSuchPlayer'],
      })
    ).rejects.toThrow(/No matching players/);
    expect(create).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("hands the language to Polyglot's bubble class when Polyglot is active", async () => {
    const { dataAccess, broadcast } = setupFoundry({ polyglot: true });

    const result = await dataAccess.createChatMessage({
      actorIdentifier: 'Wenet',
      content: 'Not by me.',
      language: 'necril',
    });

    expect(broadcast.mock.calls[0][2]).toMatchObject({ language: 'necril' });
    expect(broadcast.mock.calls[0][1]).not.toContain('(in necril)');
    expect(result.polyglotApplied).toBe(true);
  });

  // Without Polyglot, Foundry has no notion of a spoken language, so the line plays as
  // written, the same as any other bubble; polyglotApplied tells the caller it wasn't used.
  it('plays the line unmarked when Polyglot is absent, as Foundry itself would', async () => {
    const { dataAccess, broadcast } = setupFoundry();

    const result = await dataAccess.createChatMessage({
      actorIdentifier: 'Wenet',
      content: 'Not by me.',
      language: 'necril',
    });

    expect(broadcast.mock.calls[0][1]).toContain('Not by me.');
    expect(broadcast.mock.calls[0][1]).not.toContain('(in necril)');
    expect(broadcast.mock.calls[0][2].language).toBeUndefined();
    expect(result.polyglotApplied).toBe(false);
  });

  it('leaves a chat-log line unmarked when Polyglot is absent', async () => {
    const { dataAccess, create, broadcast } = setupFoundry();

    await dataAccess.createChatMessage({
      actorIdentifier: 'Wenet',
      content: 'Not by me.',
      language: 'necril',
      chatLog: true,
    });

    expect(create.mock.calls[0][0].content).toBe('Not by me.');
  });

  // Bubbles and chat-log messages are rendered as HTML on every connected client, so a
  // line is treated as plain text: markup shows up as the characters that were sent.
  describe('plain-text content', () => {
    const raw = '<img src=x onerror="alert(1)"><b>Run</b> & don\'t look back';
    const escaped =
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&lt;b&gt;Run&lt;/b&gt; &amp; don&#x27;t look back';

    it('escapes HTML in a bubble', async () => {
      const { dataAccess, broadcast } = setupFoundry();

      await dataAccess.createChatMessage({ actorIdentifier: 'Wenet', content: raw });

      expect(broadcast.mock.calls[0][1]).toBe(escaped);
    });

    it('escapes HTML in a chat-log message', async () => {
      const { dataAccess, create } = setupFoundry();

      await dataAccess.createChatMessage({ actorIdentifier: 'Wenet', content: raw, chatLog: true });

      expect(create.mock.calls[0][0].content).toBe(escaped);
    });

    it('escapes HTML in a whisper', async () => {
      const { dataAccess, create } = setupFoundry();

      await dataAccess.createChatMessage({
        actorIdentifier: 'Wenet',
        content: raw,
        whisperTo: ['Catterick'],
      });

      expect(create.mock.calls[0][0].content).toBe(escaped);
    });

    it('escapes HTML in a line Polyglot will scramble', async () => {
      const { dataAccess, broadcast } = setupFoundry({ polyglot: true });

      await dataAccess.createChatMessage({
        actorIdentifier: 'Wenet',
        content: raw,
        language: 'necril',
      });

      expect(broadcast.mock.calls[0][1]).toBe(escaped);
    });
  });

  // A whisper is private, so a target either resolves to exactly one user or the whole
  // call fails: a near-miss must never reach the wrong player, and a name that resolves
  // to nobody must never be dropped quietly while the rest go through.
  describe('whisper targets', () => {
    function whisperTo(targets: string[]) {
      const setup = setupFoundry();
      const result = setup.dataAccess.createChatMessage({
        actorIdentifier: 'Wenet',
        content: 'Come alone.',
        whisperTo: targets,
      });
      return { ...setup, result };
    }

    it('matches a user by exact id', async () => {
      const { result, create } = whisperTo(['user-2']);

      await result;
      expect(create.mock.calls[0][0].whisper).toEqual(['user-2']);
    });

    it.each(['Alice', 'ALICE', 'alice'])('matches "%s" to Alice regardless of case', async name => {
      const { result, create } = whisperTo([name]);

      await result;
      expect(create.mock.calls[0][0].whisper).toEqual(['user-alice']);
    });

    it('does not match part of a name ("Al" for Alice)', async () => {
      const { result, create } = whisperTo(['Al']);

      await expect(result).rejects.toThrow(/Al/);
      expect(create).not.toHaveBeenCalled();
    });

    it('fails the whole whisper when any one name does not resolve, naming it', async () => {
      const { result, create, broadcast } = whisperTo(['Catterick', 'Nobody']);

      await expect(result).rejects.toThrow(/Nobody/);
      expect(create).not.toHaveBeenCalled();
      expect(broadcast).not.toHaveBeenCalled();
    });

    it('lists every name that did not resolve', async () => {
      const { result } = whisperTo(['Nobody', 'Catterick', 'Ghost']);

      await expect(result).rejects.toThrow(/Nobody.*Ghost/);
    });

    // Foundry's uniqueness check is case-sensitive, so case alone can tell users apart.
    it('prefers the exact-case name when two users differ only by case', async () => {
      const first = whisperTo(['Taco']);
      await first.result;
      expect(first.create.mock.calls[0][0].whisper).toEqual(['user-taco']);

      const second = whisperTo(['TaCo']);
      await second.result;
      expect(second.create.mock.calls[0][0].whisper).toEqual(['user-taco-2']);
    });

    it('refuses a name that matches two users only by ignoring case', async () => {
      const { result, create } = whisperTo(['taco']);

      await expect(result).rejects.toThrow(/taco.*(ambiguous|Taco.*TaCo)/i);
      expect(create).not.toHaveBeenCalled();
    });
  });

  // Speaking writes to every client's canvas or the world's chat log, so it obeys the
  // same "Allow Write Operations" switch as every other write tool.
  describe('write permission', () => {
    it.each([
      ['a bubble', {}],
      ['a chat-log message', { chatLog: true }],
      ['a whisper', { whisperTo: ['Catterick'] }],
    ])('refuses %s when write operations are disabled', async (_label, delivery) => {
      const { dataAccess, create, broadcast } = setupFoundry({ allowWriteOperations: false });

      await expect(
        dataAccess.createChatMessage({
          actorIdentifier: 'Wenet',
          content: 'Sit down.',
          ...delivery,
        })
      ).rejects.toThrow(/disabled/);
      expect(create).not.toHaveBeenCalled();
      expect(broadcast).not.toHaveBeenCalled();
    });

    it('speaks when write operations are enabled', async () => {
      const { dataAccess, broadcast } = setupFoundry({ allowWriteOperations: true });

      await dataAccess.createChatMessage({ actorIdentifier: 'Wenet', content: 'Sit down.' });

      expect(broadcast).toHaveBeenCalledOnce();
    });
  });

  describe('narration (alias, no actor)', () => {
    it('posts a chat-log line under the alias, with no actor, token or bubble', async () => {
      const { dataAccess, create, getSpeaker, broadcast } = setupFoundry();

      const result = await dataAccess.createChatMessage({
        alias: 'Narrador',
        content: 'La puerta cruje.',
      });

      expect(broadcast).not.toHaveBeenCalled();
      expect(getSpeaker).not.toHaveBeenCalled();
      expect(create).toHaveBeenCalledOnce();
      const [data] = create.mock.calls[0];
      expect(data.speaker).toEqual({ scene: null, actor: null, token: null, alias: 'Narrador' });
      expect(data.content).toBe('La puerta cruje.');
      expect(data.whisper).toBeUndefined();
      expect(result).toMatchObject({ success: true, delivery: 'chatLog', speakerName: 'Narrador' });
    });

    it('whispers narration to the resolved player', async () => {
      const { dataAccess, create } = setupFoundry();

      const result = await dataAccess.createChatMessage({
        alias: 'Narrador',
        content: 'Solo tú lo oyes.',
        whisperTo: ['Alice'],
      });

      expect(create.mock.calls[0][0].whisper).toEqual(['user-alice']);
      expect(result).toMatchObject({ delivery: 'whisper', whisperedTo: 1 });
    });

    it('escapes HTML in the alias and the content', async () => {
      const { dataAccess, create } = setupFoundry();

      await dataAccess.createChatMessage({ alias: '<b>Voz</b>', content: '<i>eco</i>' });

      const [data] = create.mock.calls[0];
      expect(data.speaker.alias).not.toContain('<b>');
      expect(data.content).not.toContain('<i>');
    });

    it('prefers the actor when both an actor and an alias are given', async () => {
      const { dataAccess, broadcast } = setupFoundry();

      await dataAccess.createChatMessage({
        actorIdentifier: 'Wenet',
        alias: 'Narrador',
        content: 'Hola.',
      });

      expect(broadcast).toHaveBeenCalledOnce();
    });

    it('refuses narration when write operations are disabled', async () => {
      const { dataAccess, create } = setupFoundry({ allowWriteOperations: false });

      await expect(
        dataAccess.createChatMessage({ alias: 'Narrador', content: 'Nada.' })
      ).rejects.toThrow(/disabled/);
      expect(create).not.toHaveBeenCalled();
    });

    it('still refuses a line with no speaker at all', async () => {
      const { dataAccess } = setupFoundry();

      await expect(dataAccess.createChatMessage({ content: 'Nadie habla.' })).rejects.toThrow(
        /actorIdentifier, tokenId or alias/
      );
    });
  });

  describe('without a canvas (core noCanvas)', () => {
    it('delivers a bubble request to the chat log instead, and says so', async () => {
      const { dataAccess, create, broadcast } = setupFoundry({ noCanvas: true });

      const result = await dataAccess.createChatMessage({
        actorIdentifier: 'Wenet',
        content: 'Hola.',
      });

      expect(broadcast).not.toHaveBeenCalled();
      expect(create).toHaveBeenCalledOnce();
      expect(result).toMatchObject({ delivery: 'chatLog' });
      expect(result.note).toMatch(/no canvas/i);
    });

    it('still finds a token by id on the active scene', async () => {
      const { dataAccess, create } = setupFoundry({ noCanvas: true });

      await dataAccess.createChatMessage({ tokenId: 'tok-1', content: 'Aquí.' });

      expect(create.mock.calls[0][0].speaker).toMatchObject({ token: 'tok-1', scene: 'scene-1' });
    });
  });
});
