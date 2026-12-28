import { describe, expect, it } from 'vitest';
import {
  DM_FRIENDS_LEGACY_BUCKET_KEY,
  parseDmFriendsPersisted,
} from './global';

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const friend = { publicKey: '', addedAt: 5, eventId: 'add' };

describe('parseDmFriendsPersisted', () => {
  it('drops an address that an earlier build saved as the name', () => {
    const stored = { [PEER]: { ...friend, name: PEER } };
    expect(parseDmFriendsPersisted(JSON.stringify({ [ME]: stored }))).toEqual({
      [ME]: { [PEER]: friend },
    });
    expect(parseDmFriendsPersisted(stored)).toEqual({
      [DM_FRIENDS_LEGACY_BUCKET_KEY]: { [PEER]: friend },
    });
  });

  it('keeps a real name and a friend without a name or key', () => {
    const stored = {
      [ME]: { [PEER]: { ...friend, name: 'peer' }, [ME]: friend },
    };
    expect(parseDmFriendsPersisted(stored)).toEqual(stored);
  });
});
