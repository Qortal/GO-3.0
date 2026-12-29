import { act, renderHook } from '@testing-library/react';
import { Activity, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANDROID_BACK_EVENT } from '../../../../bridge/capacitorBridge';
import { BACK_PRIORITY, useAndroidBack } from '../../../../utils/androidBack';
import { useWayBack } from '../../useWayBack';
import { useFilesListWindow } from './useFilesListWindow';

const phone = vi.hoisted(() => ({ isAndroid: true }));
vi.mock('../../../../utils/androidApp', () => ({
  isAndroidApp: () => phone.isAndroid,
}));

const pressBack = () =>
  act(() => {
    window.dispatchEvent(
      new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true })
    );
  });

let isSectionShown = true;
const Section = ({ children }: { children: ReactNode }) => (
  <Activity mode={isSectionShown ? 'visible' : 'hidden'}>{children}</Activity>
);

const inAChat = () => {
  const leaveChat = vi.fn(() => true);
  const hook = renderHook(
    ({ channel, chat }) => {
      const list = useFilesListWindow(
        chat,
        useWayBack(`${chat}:${channel}`, true)
      );
      useAndroidBack(leaveChat, { priority: BACK_PRIORITY.detail });
      // As the window itself does.
      useAndroidBack(
        () => {
          list.close();
          return true;
        },
        { enabled: list.isOpen, priority: BACK_PRIORITY.dialog }
      );
      return list;
    },
    { initialProps: { channel: 'general', chat: '7' }, wrapper: Section }
  );
  const list = () => hook.result.current;
  return {
    go: (channel: string, chat = '7') => hook.rerender({ channel, chat }),
    leaveChat,
    open: () => act(() => list().open()),
    showMessageIn: (channel: string, goBack?: () => void) => {
      act(() => list().makeWay({ goBack, to: `7:${channel}` }));
      hook.rerender({ channel, chat: '7' });
    },
    window: () =>
      list().isOpen ? 'open' : list().isThere ? 'waiting' : 'closed',
  };
};

describe('the window with the files of a chat', () => {
  beforeEach(() => {
    phone.isAndroid = true;
    isSectionShown = true;
  });

  it('waits behind a message of its own, and Back opens it again', () => {
    const { leaveChat, open, showMessageIn, window } = inAChat();
    open();
    showMessageIn('general');
    expect(window()).toBe('waiting');
    pressBack();
    expect(window()).toBe('open');
    pressBack();
    expect(window()).toBe('closed');
    expect(leaveChat).not.toHaveBeenCalled();
    pressBack();
    expect(leaveChat).toHaveBeenCalledTimes(1);
  });

  it('comes back over the channel it was opened in', () => {
    const { go, open, showMessageIn, window } = inAChat();
    open();
    showMessageIn('news', () => go('general'));
    pressBack();
    expect(window()).toBe('open');
  });

  it('is gone once the reader went on by hand', () => {
    const { go, leaveChat, open, showMessageIn, window } = inAChat();
    open();
    showMessageIn('news');
    go('help');
    expect(window()).toBe('closed');
    pressBack();
    expect(leaveChat).toHaveBeenCalledTimes(1);
  });

  it('is not brought back when it was opened and closed since', () => {
    const { leaveChat, open, showMessageIn, window } = inAChat();
    open();
    showMessageIn('general');
    open();
    pressBack();
    expect(window()).toBe('closed');
    pressBack();
    expect(window()).toBe('closed');
    expect(leaveChat).toHaveBeenCalledTimes(1);
  });

  it('still waits after a look at another section', () => {
    const { go, open, showMessageIn, window } = inAChat();
    open();
    showMessageIn('general');
    isSectionShown = false;
    go('general');
    isSectionShown = true;
    go('general');
    expect(window()).toBe('waiting');
    pressBack();
    expect(window()).toBe('open');
  });

  it('is closed in another chat, and when this one is opened again', () => {
    const { go, open, window } = inAChat();
    open();
    go('general', '8');
    expect(window()).toBe('closed');
    go('general', '7');
    expect(window()).toBe('closed');
  });

  it('simply closes where there is no Back button', () => {
    phone.isAndroid = false;
    const { open, showMessageIn, window } = inAChat();
    open();
    showMessageIn('general');
    expect(window()).toBe('closed');
  });
});
