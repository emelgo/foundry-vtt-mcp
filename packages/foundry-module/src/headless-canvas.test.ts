import { describe, expect, it } from 'vitest';
import { parseUserList, shouldDisableCanvas } from './headless-canvas.js';

describe('parseUserList', () => {
  it('splits, trims, lowercases and drops blanks', () => {
    expect(parseUserList(' Claude , GM Bot,, ')).toEqual(['claude', 'gm bot']);
  });
  it('treats anything but a string as empty', () => {
    expect(parseUserList(undefined)).toEqual([]);
    expect(parseUserList(42)).toEqual([]);
  });
});

describe('shouldDisableCanvas', () => {
  const base = { userName: 'Claude', userList: 'Claude', noCanvas: false, alreadyTried: false };

  it('disables the canvas for a listed user, ignoring case', () => {
    expect(shouldDisableCanvas({ ...base, userName: 'claude' })).toBe(true);
  });
  it('leaves other users alone (players keep their canvas)', () => {
    expect(shouldDisableCanvas({ ...base, userName: 'Ana' })).toBe(false);
  });
  it('does nothing when noCanvas is already on', () => {
    expect(shouldDisableCanvas({ ...base, noCanvas: true })).toBe(false);
  });
  it('does not reload twice in one browser session', () => {
    expect(shouldDisableCanvas({ ...base, alreadyTried: true })).toBe(false);
  });
  it('does nothing with an empty list or no user', () => {
    expect(shouldDisableCanvas({ ...base, userList: '' })).toBe(false);
    expect(shouldDisableCanvas({ ...base, userName: undefined })).toBe(false);
  });
});
