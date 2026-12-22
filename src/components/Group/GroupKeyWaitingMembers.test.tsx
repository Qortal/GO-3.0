import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

vi.mock('../../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://node',
}));

import { memberAvatarUrl, useMemberNames } from './GroupKeyWaitingMembers';

const NAMED = 'QNamedMemberPlaceholder0000000000';
const UNNAMED = 'QUnnamedMemberPlaceholder00000000';
const LATER = 'QLaterMemberPlaceholder0000000000';
let names: Record<string, string | null>;

beforeEach(() => {
  names = { [NAMED]: 'Member One' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const address = decodeURIComponent(String(url).split('/').pop() ?? '');
      const name = names[address];
      if (name === null)
        return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ name }) };
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a member's picture", () => {
  it('is the avatar published under their name', () => {
    expect(memberAvatarUrl('Member One')).toBe(
      'http://node/arbitrary/THUMBNAIL/Member%20One/qortal_avatar?async=true'
    );
  });

  it("puts a name into the picture's address as one path part", () => {
    expect(memberAvatarUrl('Name/With Slash')).toContain(
      '/THUMBNAIL/Name%2FWith%20Slash/qortal_avatar'
    );
  });
});

describe("members' names", () => {
  it("are Core's primary names, '' for an account without one", async () => {
    const { result } = renderHook(() => useMemberNames([NAMED, UNNAMED]));
    await waitFor(() =>
      expect(result.current).toEqual({ [NAMED]: 'Member One', [UNNAMED]: '' })
    );
  });

  it("are left out while Core can't give them, and asked for again later", async () => {
    names[LATER] = null;
    const first = renderHook(() => useMemberNames([LATER]));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(first.result.current).toEqual({});
    first.unmount();
    names[LATER] = 'Member Two';
    const second = renderHook(() => useMemberNames([LATER]));
    await waitFor(() =>
      expect(second.result.current).toEqual({ [LATER]: 'Member Two' })
    );
  });
});
