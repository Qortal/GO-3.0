import { act, cleanup, render } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { Activity, memo, type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../hooks/useQdnAvatarSrc', () => ({
  useQdnAvatarSrc: () => undefined,
}));

import {
  groupsOwnerNamesAtom,
  mobileFullscreenComposerActiveAtom,
  reticulumChatSummariesAtom,
  type ReticulumChatSummaryAtomEntry,
} from '../../atoms/global';
import {
  FULLSCREEN_COMPOSER_ATTACHMENTS_SLOT_ID,
  useFullscreenComposerAttachmentSlot,
} from './composerSlots';
import { useReticulumOpenGroupSummary } from './reticulumOpenGroupSummary';
import { useSelectedGroupAvatar } from './useSelectedGroupAvatar';

// ChatGroup's own jotai readers, each in a memo owner (the chat is a memo)
// inside the phone's parked Chat section: only the <Activity> renders on a
// hide or show, with the same element, as in Group.
const renders: string[] = [];
const seen: Record<string, unknown> = {};

const AvatarOwner = memo(() => {
  const { ownerName } = useSelectedGroupAvatar('5', '', null);
  renders.push('avatar');
  seen.avatar = ownerName;
  return null;
});
const SummaryOwner = memo(() => {
  const summary = useReticulumOpenGroupSummary('5');
  renders.push('summary');
  seen.summary = summary;
  return null;
});
const SlotOwner = memo(() => {
  seen.slot = useFullscreenComposerAttachmentSlot();
  renders.push('slot');
  return null;
});

const summary = (unreadCount: number): ReticulumChatSummaryAtomEntry => ({
  groupId: 5,
  unreadCount,
  updatedAt: 1_000,
  channels: [
    {
      groupId: 5,
      channelId: 'general',
      unreadCount,
      mentionCount: 0,
      replyCount: 0,
      updatedAt: 1_000,
    },
  ],
});

const renderParked = (owner: ReactNode) => {
  const store = createStore();
  store.set(groupsOwnerNamesAtom, { '5': 'founder' });
  store.set(reticulumChatSummariesAtom, { '5': summary(1) });
  let setVisible: (visible: boolean) => void = () => undefined;
  const Section = () => {
    const [visible, setVisibleState] = useState(true);
    setVisible = setVisibleState;
    return <Activity mode={visible ? 'visible' : 'hidden'}>{owner}</Activity>;
  };
  render(
    <Provider store={store}>
      <Section />
    </Provider>
  );
  return {
    store,
    hide: () => act(() => setVisible(false)),
    show: () => act(() => setVisible(true)),
  };
};

describe("ChatGroup's atom readers parked in the Chat section", () => {
  beforeEach(() => {
    renders.length = 0;
    for (const key of Object.keys(seen)) delete seen[key];
  });

  afterEach(() => {
    cleanup();
  });

  it.each([
    ['avatar', <AvatarOwner key="avatar" />],
    ['summary', <SummaryOwner key="summary" />],
    ['slot', <SlotOwner key="slot" />],
  ])('the %s reader does not render its owner on a show', (_name, owner) => {
    const { hide, show } = renderParked(owner);
    expect(renders.length).toBeGreaterThan(0);

    hide();
    const rendersWhileHidden = renders.length;
    show();

    expect(renders.slice(rendersWhileHidden)).toEqual([]);
  });

  it('still shows what changed while hidden', () => {
    const { hide, show, store } = renderParked(
      <>
        <AvatarOwner />
        <SummaryOwner />
        <SlotOwner />
      </>
    );
    expect(seen.avatar).toBe('founder');
    expect(seen.slot).toBeNull();
    const slot = document.createElement('div');
    slot.id = FULLSCREEN_COMPOSER_ATTACHMENTS_SLOT_ID;
    document.body.appendChild(slot);

    hide();
    act(() => {
      store.set(groupsOwnerNamesAtom, { '5': 'heir' });
      store.set(reticulumChatSummariesAtom, { '5': summary(4) });
      store.set(mobileFullscreenComposerActiveAtom, true);
    });
    const rendersWhileHidden = renders.length;
    show();
    slot.remove();

    expect(seen.avatar).toBe('heir');
    expect(
      (seen.summary as ReticulumChatSummaryAtomEntry).channels?.[0]?.unreadCount
    ).toBe(4);
    expect(seen.slot).toBe(slot);
    // The avatar and summary owners render once for their change.
    const after = renders.slice(rendersWhileHidden);
    expect(after.filter((name) => name === 'avatar')).toHaveLength(1);
    expect(after.filter((name) => name === 'summary')).toHaveLength(1);
  });
});
