import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type NativeDownload = {
  options: Record<string, any>;
  resolve: (saved: {
    path: string;
    uri: string;
    name?: string;
    bytesWritten: number;
  }) => void;
  reject: (error: Error) => void;
};

// The phone: what native code is asked for, and what it tells the page.
const phone = vi.hoisted(() => {
  const listeners: { name: string; listener: (event: any) => void }[] = [];
  const downloads: any[] = [];
  return {
    listeners,
    downloads,
    tell: (name: string, event: unknown) =>
      listeners
        .filter((entry) => entry.name === name)
        .forEach((entry) => entry.listener(event)),
    FileWriter: {
      addListener: vi.fn(async (name: string, listener: () => void) => {
        const entry = { name, listener };
        listeners.push(entry);
        return {
          remove: async () => {
            listeners.splice(listeners.indexOf(entry), 1);
          },
        };
      }),
      downloadToDocuments: vi.fn(
        (options: Record<string, unknown>) =>
          new Promise((resolve, reject) => {
            downloads.push({ options, resolve, reject });
          })
      ),
      cancelDownload: vi.fn(async (_options: { transferId: string }) => ({
        cancelled: true,
      })),
      holdForDownload: vi.fn(async (_options: { ms: number }) => undefined),
      probeUrl: vi.fn(async () => ({ status: 200, ok: true })),
      storagePermissionState: vi.fn(async () => ({
        needed: false,
        state: 'granted',
      })),
    },
    QortalBackground: {
      showTransferNotification: vi.fn(
        async (_options: Record<string, unknown>) => ({ success: true })
      ),
      dismissTransferNotification: vi.fn(
        async (_options: Record<string, unknown>) => ({ success: true })
      ),
    },
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
  },
  registerPlugin: (name: string) =>
    (phone as unknown as Record<string, unknown>)[name] ?? {},
}));
vi.mock('./platform', () => ({ isCapacitor: () => true }));
vi.mock('../background/background.ts', () => ({
  createEndpoint: vi.fn(
    async (endpoint: string) => `https://node.example${endpoint}`
  ),
  getApiKeyFromStorage: vi.fn(async () => ({
    url: 'https://node.example',
    apikey: 'SECRETKEY',
  })),
  getBaseApi: vi.fn(async () => 'https://node.example'),
}));

import '../i18n/i18n';
import {
  cancelQdnSave,
  getQdnTransfers,
  minimizeQdnTransfer,
  resetQdnTransfersForTests,
} from './qdnDownloadNotifications';
import { saveQdnFileToPhone } from './qdnPhoneSave';

const save = (filename = 'Movie.mp4') =>
  saveQdnFileToPhone({
    location: { service: 'VIDEO', name: 'Publisher', identifier: 'movie' },
    endpoint: '/arbitrary/VIDEO/Publisher/movie?attachment=true',
    filename,
    mimeType: 'video/mp4',
  });
const ID = 'qdn-save:["VIDEO","Publisher","movie","Movie.mp4"]';
const SAVED = { path: '/x/Movie.mp4', uri: 'file:///x/Movie.mp4' };

/** What the node says about the file; throws while it is out of reach. */
let nodeStatus: () => Record<string, unknown>;
const READY = { status: 'READY', totalChunkCount: 100 };
/** At least, by the node's count of its chunks. */
const BYTES_OF_100_CHUNKS = 50_866_421;
const offline = () => {
  throw new TypeError('Failed to fetch');
};
const gathering = (localChunkCount: number) => ({
  status: 'DOWNLOADING',
  percentLoaded: localChunkCount,
  localChunkCount,
  totalChunkCount: 100,
});

const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const download = (index = phone.downloads.length - 1): NativeDownload =>
  phone.downloads[index];
const nativeError = (code: string, message = code) =>
  Object.assign(new Error(message), { code });
const progress = (bytesWritten: number, waiting = false, totalBytes = 1000) =>
  phone.tell('downloadProgress', {
    downloadId: download().options.downloadId,
    bytesWritten,
    totalBytes,
    waiting,
  });
const transfer = () => {
  expect(getQdnTransfers()).toHaveLength(1);
  return getQdnTransfers()[0];
};
const tray = () =>
  phone.QortalBackground.showTransferNotification.mock.calls[
    phone.QortalBackground.showTransferNotification.mock.calls.length - 1
  ]?.[0];

describe('saving a QDN file to the phone', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    resetQdnTransfersForTests();
    phone.listeners.length = 0;
    phone.downloads.length = 0;
    vi.clearAllMocks();
    nodeStatus = () => READY;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(nodeStatus())))
    );
  });

  afterEach(async () => {
    // A save left running would be joined by the next test's.
    getQdnTransfers().forEach(({ id }) => cancelQdnSave(id));
    await wait();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('waits for the connection and goes on, instead of failing', async () => {
    const end = save();
    await wait();
    progress(400);
    await wait(2000);

    progress(400, true);
    expect(transfer()).toMatchObject({
      stage: 'saving',
      waiting: true,
      percent: 40,
    });
    expect(tray()).toMatchObject({
      transferId: ID,
      title: 'Saving Movie.mp4',
      text: 'Waiting for the connection. Goes on by itself.',
      progress: 40,
      ongoing: true,
      cancelLabel: 'Cancel',
    });

    // Back: the tray says so at once, not at its next 2 percent.
    progress(401);
    expect(tray()?.text).toBe('40% · 401 B / 1000 B');
    await wait(200);
    expect(transfer().waiting).toBe(false);

    download().resolve({ ...SAVED, bytesWritten: 1000 });
    await expect(end).resolves.toMatchObject({
      success: true,
      fileUri: SAVED.uri,
      bytesWritten: 1000,
    });
    expect(transfer()).toMatchObject({ stage: 'saved', uri: SAVED.uri });
    expect(tray()?.cancelLabel).toBeUndefined();
    expect(phone.listeners).toHaveLength(0);
  });

  it('says the name the file got beside an earlier one', async () => {
    const end = save();
    await wait();
    download().resolve({
      path: 'content://media/9',
      uri: 'content://media/9',
      name: 'Movie (1).mp4',
      bytesWritten: 1000,
    });
    await expect(end).resolves.toMatchObject({ fileName: 'Movie (1).mp4' });
    expect(transfer().filename).toBe('Movie (1).mp4');
    expect(tray()?.title).toBe('Movie (1).mp4 saved');
  });

  it('shows no moving bar while it waits for the first byte', async () => {
    void save();
    await wait();
    progress(0, true, 0);
    expect(tray()).toMatchObject({ progress: -2 });
  });

  it('gives native code what the tray needs when the page is gone', async () => {
    void save();
    await wait();
    expect(download().options).toMatchObject({
      url: 'https://node.example/arbitrary/VIDEO/Publisher/movie?attachment=true',
      apiKey: 'SECRETKEY',
      tray: {
        transferId: ID,
        savingTitle: 'Saving Movie.mp4',
        savedTitle: 'Movie.mp4 saved',
        failedTitle: 'Download failed · Movie.mp4',
        cancelLabel: 'Cancel',
      },
    });
  });

  it('leaves a node out of reach to native code, then watches it gather on', async () => {
    nodeStatus = () => gathering(30);
    const end = save();
    await wait(3000);
    expect(transfer()).toMatchObject({ stage: 'gathering', percent: 30 });
    expect(phone.downloads).toHaveLength(0);

    nodeStatus = offline;
    await wait(10_000);
    expect(phone.downloads).toHaveLength(1);
    expect(download().options).toMatchObject({
      nodeHasFile: false,
      atLeastBytes: BYTES_OF_100_CHUNKS,
    });
    progress(0, true, 0);
    expect(transfer()).toMatchObject({ stage: 'saving', waiting: true });

    // Hours later the node answers again, and has not got all of it yet.
    await wait(5 * 60 * 60_000);
    nodeStatus = () => gathering(60);
    download().reject(nativeError('HTTP', 'HTTP 400 from node'));
    await wait(200);
    expect(transfer()).toMatchObject({
      stage: 'gathering',
      percent: 60,
      waiting: false,
    });
    expect(tray()?.text).toBe('Gathering from QDN · 60% · 60/100 chunks');

    nodeStatus = () => READY;
    await wait(2000);
    expect(phone.downloads).toHaveLength(2);
    expect(download().options).toMatchObject({
      nodeHasFile: true,
      atLeastBytes: BYTES_OF_100_CHUNKS,
    });
    download().resolve({ ...SAVED, bytesWritten: 1000 });
    await expect(end).resolves.toMatchObject({ success: true });
  });

  it('fails when a node that has the whole file answers with an error', async () => {
    const end = save();
    await wait();
    download().reject(nativeError('HTTP', 'HTTP 404 from node'));
    await expect(end).resolves.toEqual({
      success: false,
      error: 'HTTP 404 from node',
    });
    expect(transfer()).toMatchObject({
      stage: 'failed',
      error: 'HTTP 404 from node',
    });
    expect(phone.downloads).toHaveLength(1);
  });

  // Blocked by CORS, say: the status never comes, however often it is asked.
  it('takes the word of a node that only native code reaches', async () => {
    nodeStatus = offline;
    const end = save();
    for (let round = 1; round <= 5; round++) {
      await wait(10_000);
      expect(phone.downloads).toHaveLength(round);
      expect(download().options.nodeHasFile).toBe(false);
      expect(download().options).not.toHaveProperty('atLeastBytes');
      download().reject(nativeError('HTTP', 'HTTP 404 from node'));
    }
    await expect(end).resolves.toEqual({
      success: false,
      error: 'HTTP 404 from node',
    });
    await wait(60_000);
    expect(phone.downloads).toHaveLength(5);
  });

  it.each([
    ['NO_CONNECTION', 'No connection to the node'],
    ['FILE_CHANGED', 'The file on the node kept changing'],
    ['STORAGE', 'Failed to save file: no room'],
  ])('says why it ended for good (%s)', async (code, text) => {
    const end = save();
    await wait();
    download().reject(nativeError(code, 'Failed to save file: no room'));
    await expect(end).resolves.toEqual({ success: false, error: text });
    expect(transfer()).toMatchObject({ stage: 'failed', error: text });
  });

  it('keeps the phone awake while the node gathers the file', async () => {
    nodeStatus = () => gathering(1);
    void save();
    await wait(65_000);
    const held = phone.FileWriter.holdForDownload.mock.calls.length;
    expect(held).toBe(3);
    expect(phone.FileWriter.holdForDownload).toHaveBeenCalledWith({
      ms: 60_000,
    });

    // Then native code does it, for as long as there is something to fetch.
    nodeStatus = () => READY;
    await wait(10_000 * 60);
    expect(phone.FileWriter.holdForDownload.mock.calls.length).toBe(held);
  });

  it('is cancelled while the node gathers the file', async () => {
    nodeStatus = () => gathering(10);
    const end = save();
    await wait(2000);
    expect(transfer().cancellable).toBe(true);

    cancelQdnSave(ID);
    await expect(end).resolves.toEqual({
      success: false,
      cancelled: true,
      error: 'User declined to save file',
    });
    expect(getQdnTransfers()).toHaveLength(0);
    expect(
      phone.QortalBackground.dismissTransferNotification
    ).toHaveBeenCalledWith({ transferId: ID });
    await wait(60_000);
    expect(phone.downloads).toHaveLength(0);
  });

  it('is cancelled at once, also when a request hangs', async () => {
    const end = save();
    await wait();
    progress(400, true);
    // Native code never answers in this test.
    cancelQdnSave(ID);
    await expect(end).resolves.toMatchObject({ cancelled: true });
    expect(phone.FileWriter.cancelDownload).toHaveBeenCalledWith({
      transferId: ID,
    });
    expect(getQdnTransfers()).toHaveLength(0);
    expect(phone.listeners).toHaveLength(0);
  });

  it('is saved after all when the cancel comes too late', async () => {
    const end = save();
    await wait();
    progress(1000);
    phone.FileWriter.cancelDownload.mockResolvedValueOnce({ cancelled: false });
    cancelQdnSave(ID);
    await wait();
    expect(getQdnTransfers()).toHaveLength(1);
    download().resolve({ ...SAVED, bytesWritten: 1000 });
    await expect(end).resolves.toMatchObject({ success: true });
    expect(transfer()).toMatchObject({ stage: 'saved', uri: SAVED.uri });
  });

  it('is cancelled from the notification tray', async () => {
    nodeStatus = () => gathering(10);
    const end = save();
    await wait(2000);
    phone.tell('downloadCancelled', { transferId: 'another save' });
    expect(getQdnTransfers()).toHaveLength(1);
    phone.tell('downloadCancelled', { transferId: ID });
    await expect(end).resolves.toMatchObject({ cancelled: true });
    expect(getQdnTransfers()).toHaveLength(0);
  });

  it('joins a save of the same file that is on its way', async () => {
    const first = save();
    await wait();
    progress(400);
    await wait(200);
    minimizeQdnTransfer(ID);

    const second = save();
    await wait();
    expect(phone.downloads).toHaveLength(1);
    expect(transfer()).toMatchObject({ percent: 40, minimized: false });

    // Under another name it is another file.
    void save('Copy.mp4');
    await wait();
    expect(phone.downloads).toHaveLength(2);

    download(0).resolve({ ...SAVED, bytesWritten: 1000 });
    await expect(first).resolves.toMatchObject({ success: true });
    await expect(second).resolves.toMatchObject({ success: true });

    // Once it has ended, asking again saves it again.
    void save();
    await wait();
    expect(phone.downloads).toHaveLength(3);
  });

  it('does not take two files for one', async () => {
    const saveOf = (name: string, identifier: string) =>
      saveQdnFileToPhone({
        location: { service: 'VIDEO', name, identifier },
        endpoint: '/arbitrary/VIDEO/x',
        filename: 'Movie.mp4',
      });
    void saveOf('Publisher/a', 'b');
    void saveOf('Publisher', 'a/b');
    await wait();
    expect(phone.downloads).toHaveLength(2);
  });
});
