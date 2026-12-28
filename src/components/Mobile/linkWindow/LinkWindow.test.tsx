import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  pin: null as unknown,
  openFolder: vi.fn(),
  native: true,
  share: vi.fn(async (_options: unknown) => undefined),
}));

vi.mock('../useTopBarPin', () => ({ useTopBarPin: () => mocks.pin }));
vi.mock('../tabsHome/folderToOpen', () => ({
  openFolderInAppsWindow: (...args: unknown[]) => mocks.openFolder(...args),
}));
vi.mock('@capacitor/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capacitor/core')>()),
  Capacitor: { isNativePlatform: () => mocks.native },
}));
vi.mock('@capacitor/share', () => ({ Share: { share: mocks.share } }));
vi.mock('react-qr-code', () => ({
  default: ({ value }: { value: string }) => <div data-qr={value} />,
}));

// The real strings: a button's name is what a screen reader says.
import '../../../i18n/i18n';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { LinkWindow } from './LinkWindow';

const URL = 'qortal://APP/Torq/post/1';
const WEB = 'https://qortal.name/APP/Torq/post/1';
const TAB = { tabId: 't1', service: 'APP', name: 'Torq' };

const setUp = (props: Partial<Parameters<typeof LinkWindow>[0]> = {}) => {
  const store = createStore();
  const onClose = vi.fn();
  const onReload = vi.fn();
  const onNeedsRoom = vi.fn();
  render(
    <Provider store={store}>
      <LinkWindow
        onClose={onClose}
        onNeedsRoom={onNeedsRoom}
        onReload={onReload}
        tab={TAB}
        title="Torq"
        url={URL}
        {...props}
      />
    </Provider>
  );
  return { onClose, onNeedsRoom, onReload, store };
};
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
const chooseWeb = () =>
  fireEvent.click(screen.getByRole('radio', { name: 'Web link' }));

const snacks: unknown[] = [];
const onSnack = (event: CustomEvent) => snacks.push(event.detail);
const writeText = vi.fn(async (_text: string) => undefined);

beforeEach(() => {
  mocks.pin = { folder: null, pinned: false, toggle: vi.fn() };
  mocks.native = true;
  mocks.share.mockClear();
  mocks.openFolder.mockClear();
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  snacks.length = 0;
  subscribeToEvent('openGlobalSnackBar', onSnack);
});
afterEach(() => unsubscribeFromEvent('openGlobalSnackBar', onSnack));

describe('LinkWindow', () => {
  it('pins the app, and stays to show that it is', async () => {
    const { onClose } = setUp();
    const button = screen.getByRole('button', { name: 'Pin' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button);
    expect((mocks.pin as { toggle: unknown }).toggle).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('unpins a pinned app', () => {
    mocks.pin = { folder: null, pinned: true, toggle: vi.fn() };
    setUp();
    expect(screen.getByRole('button', { name: 'Unpin' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('has no pin where there is nothing to pin', () => {
    mocks.pin = null;
    setUp();
    expect(screen.queryByRole('button', { name: 'Pin' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeVisible();
  });

  it('names the folder the app is in, and opens it', async () => {
    mocks.pin = {
      folder: { id: 'f1', name: 'Social' },
      pinned: true,
      toggle: vi.fn(),
    };
    const { onClose, store } = setUp();
    expect(screen.getByText('Social')).toBeVisible();
    await press('Open Social');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.openFolder).toHaveBeenCalledExactlyOnceWith(store, 'f1');
  });

  it('names no folder for an app that is in none', () => {
    setUp();
    expect(screen.queryByText('In this folder')).toBeNull();
  });

  it('copies the link, says so and goes', async () => {
    const { onClose } = setUp();
    await press('Copy');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(URL);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(snacks).toEqual([{ message: 'Link copied', type: 'success' }]);
  });

  it('says when it could not be copied', async () => {
    writeText.mockRejectedValue(new Error('locked'));
    setUp();
    await press('Copy');
    expect(snacks).toEqual([expect.objectContaining({ type: 'error' })]);
  });

  it('turns it into a web link, to copy, share and show', async () => {
    setUp();
    expect(screen.getByText('Opens in Qortal GO and Qortal Hub')).toBeVisible();
    chooseWeb();
    expect(
      screen.getByText('Opens in any browser, through qortal.name')
    ).toBeVisible();

    await press('Copy');
    expect(writeText).toHaveBeenLastCalledWith(WEB);
    await press('Share');
    expect(mocks.share).toHaveBeenLastCalledWith({
      dialogTitle: 'Share link',
      text: WEB,
      title: 'Torq',
    });
    await press('QR code');
    expect(screen.getByTestId('link-qr-code')).toHaveTextContent(WEB);
    expect(document.querySelector(`[data-qr="${WEB}"]`)).not.toBeNull();
  });

  it('shares the Qortal link unless the web link was chosen', async () => {
    const { onClose } = setUp();
    await press('Share');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.share).toHaveBeenCalledWith(
      expect.objectContaining({ text: URL })
    );
  });

  it('has no web link for what no browser can open', () => {
    setUp({ url: 'qortal://DOCUMENT_PRIVATE/Alice/app' });
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('button', { name: 'Share' })).toBeVisible();
  });

  it('makes room for the QR code, and takes it away again', async () => {
    const { onNeedsRoom } = setUp();
    await press('QR code');
    expect(onNeedsRoom).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('link-qr-code')).toBeInTheDocument();
    await press('QR code');
    expect(onNeedsRoom).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('link-qr-code')).toBeNull();
  });

  it('loads the page again, where there is one', async () => {
    const { onClose, onReload } = setUp();
    await press('Reload');
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cannot reload without a tab', () => {
    setUp({ onReload: undefined });
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDisabled();
  });
});
