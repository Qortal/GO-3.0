import { createStore } from 'jotai';
import { describe, expect, it } from 'vitest';
import {
  blockedAddressesAtom,
  directChatHasUnreadAtom,
  memberDirectsAtom,
  reticulumChatEnabledAtom,
  userInfoAtom,
} from './global';

describe('directChatHasUnreadAtom', () => {
  it('leaves out a blocked person with Reticulum chat off', () => {
    const store = createStore();
    store.set(reticulumChatEnabledAtom, false);
    store.set(userInfoAtom, { address: 'Qme' });
    store.set(memberDirectsAtom, [
      { address: 'Qbob', sender: 'Qbob', timestamp: Date.now() },
    ]);
    expect(store.get(directChatHasUnreadAtom)).toBe(true);
    store.set(blockedAddressesAtom, { Qbob: true });
    expect(store.get(directChatHasUnreadAtom)).toBe(false);
  });
});
