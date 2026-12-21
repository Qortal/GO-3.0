import { afterEach, describe, expect, it, vi } from 'vitest';

// The real background-cases.ts with background.ts replaced: GO's own group
// and name screens send the fee their dialog showed as `approvedFee`, and
// each case passes it on, so the background function refuses a higher node
// fee before signing.

vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../background', () => ({
  banFromGroup: vi.fn(async () => ({ signature: 'SIG' })),
  cancelBan: vi.fn(async () => ({ signature: 'SIG' })),
  cancelInvitationToGroup: vi.fn(async () => ({ signature: 'SIG' })),
  createGroup: vi.fn(async () => ({ signature: 'SIG' })),
  inviteToGroup: vi.fn(async () => ({ signature: 'SIG' })),
  joinGroup: vi.fn(async () => ({ signature: 'SIG' })),
  kickFromGroup: vi.fn(async () => ({ signature: 'SIG' })),
  leaveGroup: vi.fn(async () => ({ signature: 'SIG' })),
  makeAdmin: vi.fn(async () => ({ signature: 'SIG' })),
  registerName: vi.fn(async () => ({ signature: 'SIG' })),
  removeAdmin: vi.fn(async () => ({ signature: 'SIG' })),
  updateName: vi.fn(async () => ({ signature: 'SIG' })),
}));

import {
  banFromGroupCase,
  cancelBanCase,
  cancelInvitationToGroupCase,
  createGroupCase,
  inviteToGroupCase,
  joinGroupCase,
  kickFromGroupCase,
  leaveGroupCase,
  makeAdminCase,
  registerNameCase,
  removeAdminCase,
  updateNameCase,
} from '../background-cases';
import {
  banFromGroup,
  cancelBan,
  cancelInvitationToGroup,
  createGroup,
  inviteToGroup,
  joinGroup,
  kickFromGroup,
  leaveGroup,
  makeAdmin,
  registerName,
  removeAdmin,
  updateName,
} from '../background';
import { FeeNotApprovedError } from '../../transactions/paymentSafety';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Handler = (request: any, event: any) => Promise<void>;
/* eslint-enable @typescript-eslint/no-explicit-any */

const SHOWN_FEE = '0.01230000';
const MEMBER = 'QBobAddress00000000000000000000002';

afterEach(() => {
  vi.clearAllMocks();
});

const CASES: [string, Handler, Record<string, unknown>, unknown][] = [
  ['joinGroup', joinGroupCase, { groupId: 7 }, joinGroup],
  ['leaveGroup', leaveGroupCase, { groupId: 7 }, leaveGroup],
  [
    'inviteToGroup',
    inviteToGroupCase,
    { groupId: 7, qortalAddress: MEMBER, inviteTime: 10800 },
    inviteToGroup,
  ],
  [
    'cancelInvitationToGroup',
    cancelInvitationToGroupCase,
    { groupId: 7, qortalAddress: MEMBER },
    cancelInvitationToGroup,
  ],
  [
    'kickFromGroup',
    kickFromGroupCase,
    { groupId: 7, qortalAddress: MEMBER },
    kickFromGroup,
  ],
  [
    'banFromGroup',
    banFromGroupCase,
    { groupId: 7, qortalAddress: MEMBER, rBanTime: 0 },
    banFromGroup,
  ],
  [
    'cancelBan',
    cancelBanCase,
    { groupId: 7, qortalAddress: MEMBER },
    cancelBan,
  ],
  [
    'makeAdmin',
    makeAdminCase,
    { groupId: 7, qortalAddress: MEMBER },
    makeAdmin,
  ],
  [
    'removeAdmin',
    removeAdminCase,
    { groupId: 7, qortalAddress: MEMBER },
    removeAdmin,
  ],
  [
    'createGroup',
    createGroupCase,
    {
      groupName: 'newgroup',
      groupDescription: '',
      groupType: 1,
      groupApprovalThreshold: 0,
      minBlock: 5,
      maxBlock: 60,
    },
    createGroup,
  ],
  ['registerName', registerNameCase, { name: 'myname' }, registerName],
  [
    'updateName',
    updateNameCase,
    { oldName: 'myname', newName: 'mynewname', description: '' },
    updateName,
  ],
];

describe('group and name cases pass on the fee the dialog showed', () => {
  it.each(CASES)('%s', async (action, handler, payload, signs) => {
    const postMessage = vi.fn();
    await handler(
      { requestId: 'r1', payload: { ...payload, approvedFee: SHOWN_FEE } },
      { source: { postMessage }, origin: 'http://localhost' }
    );

    expect(signs).toHaveBeenCalledTimes(1);
    expect(signs).toHaveBeenCalledWith(
      expect.objectContaining({ ...payload, approvedFee: SHOWN_FEE })
    );
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action, payload: { signature: 'SIG' } }),
      'http://localhost'
    );
  });
});

describe("joinGroup's refusal", () => {
  const answerTo = async (error: Error) => {
    vi.mocked(joinGroup).mockRejectedValueOnce(error);
    const postMessage = vi.fn();
    await joinGroupCase(
      { requestId: 'r1', payload: { groupId: 7, approvedFee: SHOWN_FEE } },
      { source: { postMessage }, origin: 'http://localhost' }
    );
    return postMessage.mock.calls[0][0];
  };

  it("says when it is GO's own fee refusal, whose message is in GO's language", async () => {
    const refusal = new FeeNotApprovedError('The fee went up.');
    expect(await answerTo(refusal)).toMatchObject({
      action: 'joinGroup',
      error: 'The fee went up.',
      code: 'FEE_NOT_APPROVED',
    });
  });

  it('carries no code for anything else', async () => {
    const answer = await answerTo(new TypeError('Failed to fetch'));
    expect(answer).toMatchObject({ error: 'Failed to fetch' });
    expect(answer).not.toHaveProperty('code');
  });
});
