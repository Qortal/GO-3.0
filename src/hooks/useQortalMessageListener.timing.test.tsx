import { act, render, renderHook } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { useLayoutEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../qortal/get', () => ({ saveFile: vi.fn() }));
vi.mock('../utils/mobileFileSave', () => ({
  isSilentSaveFile: vi.fn(() => false),
  mobileSaveLocationLabelFor: vi.fn(() => ''),
  saveBlobToMobileDocuments: vi.fn(),
}));
vi.mock('../utils/qdnDownloadNotifications', () => ({
  beginQdnSaveNotification: vi.fn(),
  cancelQdnSaveNotification: vi.fn(),
  claimQappFetchForSave: vi.fn(() => null),
  continueQdnSaveNotification: vi.fn(),
  declineQdnSave: vi.fn(),
  failQdnSaveNotification: vi.fn(),
  finishQdnSaveNotification: vi.fn(),
  reportQdnTransferProgress: vi.fn(),
}));
vi.mock('../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    infoSnackGlobalAtom: atom(null),
    navigationControllerAtom: atom({}),
    openSnackGlobalAtom: atom(false),
  };
});

import { navigationControllerAtom } from '../atoms/global';
import { useQortalMessageListener } from './useQortalMessageListener';

const store = getDefaultStore();

const fakeFrameWindow = () =>
  ({
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as Window & {
    addEventListener: ReturnType<typeof vi.fn>;
  };

// AppViewer gives the frame its address in the render that mounts it, so the
// request listener has to be on during that commit, before the app can post.
describe('useQortalMessageListener timing', () => {
  it('listens before the commit that mounts the frame is over', () => {
    const frameWindow = fakeFrameWindow();
    const iframe = document.createElement('iframe');
    let listeningAtLayout: boolean | null = null;

    const Viewer = () => {
      useQortalMessageListener(
        frameWindow,
        { current: iframe },
        'tab-1',
        false,
        'Q-Tube',
        'APP',
        undefined
      );
      return null;
    };
    // Rendered after the viewer: its layout effect runs after the viewer's.
    const Probe = () => {
      useLayoutEffect(() => {
        listeningAtLayout = frameWindow.addEventListener.mock.calls.some(
          ([type]) => type === 'message'
        );
      }, []);
      return null;
    };

    const { unmount } = render(
      <>
        <Viewer />
        <Probe />
      </>
    );
    expect(listeningAtLayout).toBe(true);

    unmount();
    expect(frameWindow.removeEventListener).toHaveBeenCalledWith(
      'message',
      expect.any(Function)
    );
  });

  it('leaves the navigation state as it is for the same report', () => {
    const { result } = renderHook(() =>
      useQortalMessageListener(
        fakeFrameWindow(),
        { current: document.createElement('iframe') },
        'tab-nav',
        false,
        'Q-Tube',
        'APP',
        undefined
      )
    );
    const before = store.get(navigationControllerAtom) as Record<
      string,
      { currentLink?: string }
    >;
    expect(before['tab-nav']).toMatchObject({
      currentLink: 'qortal://APP/Q-Tube',
      hasBack: false,
      hasForward: false,
    });

    // A new, equal history: the report runs again with the same values.
    act(() => result.current.resetHistory());
    expect(store.get(navigationControllerAtom)).toBe(before);

    // A real change still gets through.
    act(() => result.current.changeCurrentIndex(1));
    const after = store.get(navigationControllerAtom) as Record<
      string,
      { hasBack?: boolean }
    >;
    expect(after).not.toBe(before);
    expect(after['tab-nav'].hasBack).toBe(true);
  });
});
