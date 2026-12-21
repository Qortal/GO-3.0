import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('i18next', () => ({
  default: { t: (key: string) => key },
}));

// What GO tells its request handlers about the tab a Q-App request came
// from: a private app's, a preview's and Dev Mode's requests are marked, so
// they never use an app budget.

// Installs window.sendMessage, the bridge to GO's request handlers.
import '../messaging/MessagesToBackground';
import { useQortalMessageListener } from './useQortalMessageListener';

const APP_ORIGIN = 'http://node.test';

/** The appInfo of the next request that reaches GO's handlers. */
const nextAppInfo = () =>
  new Promise<Record<string, unknown>>((resolve) => {
    vi.spyOn(window, 'postMessage').mockImplementation((message: any) => {
      if (message?.type === 'backgroundMessage') resolve(message.appInfo);
    });
  });

let iframe: HTMLIFrameElement | null = null;

const publishFromTab = async (
  tab: { isDevMode?: boolean; isPrivate?: boolean; isPreview?: boolean } = {}
) => {
  iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  Object.defineProperty(iframe, 'src', {
    configurable: true,
    get: () => `${APP_ORIGIN}/render/APP/Opened-App`,
  });
  renderHook(() =>
    useQortalMessageListener(
      window,
      { current: iframe },
      7,
      !!tab.isDevMode,
      tab.isDevMode ? 'devapp' : 'Opened-App',
      'APP',
      undefined,
      undefined,
      { isPrivate: !!tab.isPrivate, isPreview: !!tab.isPreview }
    )
  );
  const appInfo = nextAppInfo();
  const event = new MessageEvent('message', {
    data: {
      action: 'PUBLISH_QDN_RESOURCE',
      service: 'BLOG_POST',
      requestedHandler: 'UI',
    },
    origin: APP_ORIGIN,
    source: iframe.contentWindow,
  });
  Object.defineProperty(event, 'ports', {
    value: [{ postMessage: () => {} }],
  });
  window.dispatchEvent(event);
  return appInfo;
};

afterEach(() => {
  iframe?.remove();
  iframe = null;
  vi.restoreAllMocks();
});

describe('the tab a Q-App request came from', () => {
  it('names a Q-App in a tab, unmarked', async () => {
    await expect(publishFromTab()).resolves.toEqual({
      name: 'Opened-App',
      service: 'APP',
      tabId: 7,
    });
  });

  it('marks a private app', async () => {
    await expect(publishFromTab({ isPrivate: true })).resolves.toMatchObject({
      isPrivate: true,
    });
  });

  it('marks a preview of an unpublished app', async () => {
    await expect(publishFromTab({ isPreview: true })).resolves.toMatchObject({
      isPreview: true,
    });
  });

  it('marks an app in Dev Mode', async () => {
    await expect(publishFromTab({ isDevMode: true })).resolves.toMatchObject({
      isDevMode: true,
      name: 'devapp',
    });
  });
});
