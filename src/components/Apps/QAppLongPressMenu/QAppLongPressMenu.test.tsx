import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';

const mocks = vi.hoisted(() => ({
  press: null as null | ((event: unknown) => void),
  install: vi.fn(async (_options: { source: string; config: object }) => ({
    installed: true,
  })),
  remove: vi.fn(async () => {}),
  frame: null as null | { src: string },
  run: vi.fn(async () => {}),
  copyPictures: true,
}));

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    },
  };
});
vi.mock('../../../plugins/QappPress', () => ({
  QappPress: {
    install: mocks.install,
    addListener: vi.fn(async (name: string, listener: (e: unknown) => void) => {
      if (name === 'press') mocks.press = listener;
      return { remove: mocks.remove };
    }),
  },
}));
vi.mock('./qappPressTarget', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./qappPressTarget')>()),
  appFrameAt: () => mocks.frame,
}));
vi.mock('./qappMenuActions', () => ({ runQAppMenuAction: mocks.run }));
vi.mock('../../../utils/nativeClipboardImage', () => ({
  hasNativeClipboardImages: () => mocks.copyPictures,
}));

import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import {
  BACK_PRIORITY,
  registerAndroidBackHandler,
} from '../../../utils/androidBack';
import { closeGoWindows } from '../../../utils/closeGoWindows';
import {
  MENU_OPEN_MS,
  QAppLongPressMenu,
  resetQAppLongPressInstall,
} from './QAppLongPressMenu';

const NODE = 'http://127.0.0.1:12391';

const press = (report: Record<string, unknown>, origin = NODE) =>
  act(() =>
    mocks.press?.({
      menuId: 'menu-1',
      origin,
      mainFrame: false,
      x: 30,
      y: 400,
      report: JSON.stringify({ t: 'press', v: 1, ...report }),
    })
  );

/** Android's Back button; true when something took it. */
const back = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const NAMED = {
  name: { kind: 'name', value: 'Publisher' },
  selection: 'Publisher',
};

beforeEach(() => {
  mocks.frame = { src: `${NODE}/render/APP/Opened-App` };
  mocks.press = null;
  resetQAppLongPressInstall();
});

afterEach(() => {
  vi.clearAllMocks();
});

const mounted = async (enabled = true) => {
  const view = render(<QAppLongPressMenu enabled={enabled} />);
  await waitFor(() => expect(mocks.press).toBeTruthy());
  return view;
};

describe('QAppLongPressMenu', () => {
  it('runs the frame script in every frame, once', async () => {
    const view = await mounted();
    view.rerender(<QAppLongPressMenu enabled={false} />);
    expect(mocks.install).toHaveBeenCalledTimes(1);
    const { source, config } = mocks.install.mock.calls[0][0];
    expect(source).toMatch(/^function qappPressFrame/);
    expect(config).toMatchObject({
      channel: 'goQappPress',
      topOrigin: window.location.origin,
    });
  });

  it('opens on a long press in an app, and looks a name up in the Explorer', async () => {
    await mounted();
    press(NAMED);
    expect(screen.getByText('Opened-App')).toBeTruthy();
    fireEvent.click(screen.getByText('See “Publisher” in Explorer'));
    expect(mocks.run).toHaveBeenCalledWith(
      'lookUp',
      expect.objectContaining({
        menuId: 'menu-1',
        app: { nodeOrigin: NODE, appName: 'Opened-App', service: 'APP' },
      })
    );
    await waitFor(() => expect(screen.queryByText('Copy')).toBeNull());
  });

  it("shows a picture's items, and a streamed video's reason", async () => {
    await mounted();
    press({ picture: { src: `blob:${NODE}/1`, loaded: true } });
    expect(screen.getByText('Save picture')).toBeTruthy();
    expect(screen.getByText('Copy picture')).toBeTruthy();
    act(() => closeGoWindows());
    await waitFor(() => expect(screen.queryByText('Save picture')).toBeNull());
    press({
      video: {
        src: `blob:${NODE}/2`,
        stream: true,
        hasAudio: true,
        error: false,
        frame: true,
      },
    });
    expect(screen.getByText('Save video').closest('button')?.disabled).toBe(
      true
    );
    expect(screen.getByText(/the app plays it in parts/)).toBeTruthy();
    // Its frame can still be had.
    fireEvent.click(screen.getByText('Save video frame'));
    expect(mocks.run).toHaveBeenCalledWith('saveVideoFrame', expect.anything());
  });

  it("offers a video's sound as an M4A file", async () => {
    await mounted();
    press({
      video: {
        src: `${NODE}/arbitrary/VIDEO/Publisher/vid-1`,
        stream: false,
        hasAudio: true,
        error: false,
        frame: true,
      },
    });
    expect(screen.getByText('Save the sound')).toBeTruthy();
    expect(screen.getByText('as an M4A file')).toBeTruthy();
    fireEvent.click(screen.getByText('Save the sound'));
    expect(mocks.run).toHaveBeenCalledWith('saveSoundM4a', expect.anything());
  });

  it("opens nothing for a frame that isn't the app under the finger", async () => {
    await mounted();
    press(NAMED, 'http://127.0.0.1:9999');
    expect(screen.queryByText('Copy')).toBeNull();
    mocks.frame = null;
    press(NAMED);
    expect(screen.queryByText('Copy')).toBeNull();
  });

  it('opens nothing for a report that offers nothing, or one that is no report', async () => {
    await mounted();
    press({ selection: '' });
    act(() => mocks.press?.({ menuId: 'menu-2', origin: NODE, report: '{' }));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens nothing while GO is locked or signed out, and closes then', async () => {
    const view = await mounted();
    press(NAMED);
    expect(screen.getByText('Copy')).toBeTruthy();
    view.rerender(<QAppLongPressMenu enabled={false} />);
    await waitFor(() => expect(screen.queryByText('Copy')).toBeNull());
    press(NAMED);
    expect(screen.queryByText('Copy')).toBeNull();
  });

  it('closes on Back before what the app under it put on Back', async () => {
    // An app in full screen (SET_FULL_SCREEN), or Q-Manager over a chat.
    const underneath = vi.fn(() => true);
    const unregister = registerAndroidBackHandler(
      underneath,
      BACK_PRIORITY.overlay
    );
    try {
      await mounted();
      press(NAMED);
      expect(screen.getByText('Copy')).toBeTruthy();
      expect(back()).toBe(true);
      await waitFor(() => expect(screen.queryByText('Copy')).toBeNull());
      expect(underneath).not.toHaveBeenCalled();
      // With the sheet gone, Back is the app's again.
      back();
      expect(underneath).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it('closes by itself before native forgets the menu', async () => {
    await mounted();
    vi.useFakeTimers();
    try {
      press(NAMED);
      expect(screen.getByText('Copy')).toBeTruthy();
      act(() => vi.advanceTimersByTime(MENU_OPEN_MS - 1));
      expect(screen.getByText('Copy')).toBeTruthy();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.queryByText('Copy')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops listening when it goes', async () => {
    const view = await mounted();
    view.unmount();
    await waitFor(() => expect(mocks.remove).toHaveBeenCalled());
  });
});
