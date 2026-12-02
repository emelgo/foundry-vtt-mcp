import { describe, expect, it } from 'vitest';
import { resolveMethod, serialize } from './module-apis.js';

class Api {
  sub = { hola: (x: number) => x + 1 };
  greet(n: string) {
    return `hola ${n}`;
  }
  _privado() {
    return 1;
  }
}

describe('resolveMethod', () => {
  const api = new Api();
  it('finds own and class methods, also nested', () => {
    expect(resolveMethod(api, 'greet').fn.call(api, 'Ana')).toBe('hola Ana');
    expect(resolveMethod(api, 'sub.hola').fn(1)).toBe(2);
  });
  it('refuses to leave the API', () => {
    for (const m of ['constructor', 'greet.constructor', '__proto__.greet', 'greet.call', 'toString', 'hasOwnProperty', 'sub.constructor.constructor', '_privado', 'sub.valueOf']) {
      expect(() => resolveMethod(api, m), m).toThrow();
    }
  });
  it('refuses the Function constructor and eval', () => {
    expect(() => resolveMethod({ f: Function }, 'f')).toThrow();
    expect(() => resolveMethod({ e: (globalThis as any).eval }, 'e')).toThrow();
  });
});

describe('serialize', () => {
  it('summarises documents and drops functions', () => {
    expect(serialize({ documentName: 'Actor', uuid: 'Actor.x', name: 'Ana', type: 'character' })).toEqual({ uuid: 'Actor.x', name: 'Ana', type: 'character' });
    expect(serialize({ a: 1, f: () => 1 })).toEqual({ a: 1 });
  });
});
