import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const plugin = vi.hoisted(() => ({
  showTransferNotification: vi.fn(
    async (_options: Record<string, unknown>) => ({
      success: true,
    })
  ),
  dismissTransferNotification: vi.fn(
    async (_options: Record<string, unknown>) => ({
      success: true,
    })
  ),
}));

vi.mock('../plugins/QortalBackground', () => ({ QortalBackground: plugin }));
// The app's i18n setup, so labels resolve the way they do on the phone.
import '../i18n/i18n';
vi.mock('./platform', () => ({ isCapacitor: () => true }));

import {
  beginQappFetch,
  beginQdnSaveNotification,
  cancelQappFetch,
  cancelQdnSave,
  cancelQdnSaveNotification,
  claimQappFetchForSave,
  completeQappFetch,
  continueQdnSaveNotification,
  countUnseenQdnDownloads,
  declineQdnSave,
  dismissQdnTransfer,
  failQappFetch,
  failQdnSaveNotification,
  finishQdnSaveNotification,
  getPanelSavedQdnFiles,
  getQdnTransfers,
  getSavedQdnFiles,
  hideSavedQdnFilesFromPanel,
  markSavedQdnFilesSeen,
  minimizeQdnTransfer,
  removeSavedQdnFile,
  reportQappFetchProgress,
  reportQdnGatherProgress,
  reportQdnTransferProgress,
  resetQdnTransfersForTests,
  retryQdnSave,
  subscribeQdnTransfers,
} from './qdnDownloadNotifications';

const setGoVisible = (visible: boolean) =>
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (visible ? 'visible' : 'hidden'),
  });
const unseen = () =>
  countUnseenQdnDownloads(getQdnTransfers(), getSavedQdnFiles());

const lastNotification = () =>
  plugin.showTransferNotification.mock.calls.at(-1)?.[0] as Record<
    string,
    unknown
  >;
const only = () => {
  const transfers = getQdnTransfers();
  expect(transfers).toHaveLength(1);
  return transfers[0];
};

describe('QDN transfer progress', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setGoVisible(true);
    localStorage.clear();
    resetQdnTransfersForTests();
    plugin.showTransferNotification.mockClear();
    plugin.dismissTransferNotification.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the percent a save in steps gives, with its bytes', () => {
    beginQdnSaveNotification('steps', 'clip.m4a', { stage: 'saving' });
    vi.advanceTimersByTime(2000);
    // The video is in (50 of 50 bytes), its sound is part way out.
    reportQdnTransferProgress('steps', 50, 50, 85);
    vi.advanceTimersByTime(500);
    expect(only()).toMatchObject({
      stage: 'saving',
      percent: 85,
      bytes: 50,
      totalBytes: 50,
    });
    expect(lastNotification()).toMatchObject({ progress: 85 });
  });

  it('counts from 0 again in the tray once the node has the file', () => {
    beginQdnSaveNotification('save:g', 'clip.mp4');
    vi.advanceTimersByTime(2000);
    reportQdnGatherProgress('save:g', 98);
    expect(lastNotification()).toMatchObject({ progress: 98 });
    vi.advanceTimersByTime(2000);
    reportQdnTransferProgress('save:g', 5, 100);
    expect(lastNotification()).toMatchObject({
      title: 'Saving clip.mp4',
      progress: 5,
    });
    // The same goes for a save that has to start over.
    vi.advanceTimersByTime(2000);
    reportQdnTransferProgress('save:g', 60, 100);
    vi.advanceTimersByTime(2000);
    reportQdnTransferProgress('save:g', 1, 100);
    expect(lastNotification()).toMatchObject({ progress: 1 });
  });

  it('offers Cancel in the tray only while the save runs', () => {
    const cancel = vi.fn();
    beginQdnSaveNotification('save:c', 'clip.mp4', { cancel });
    expect(lastNotification()).toMatchObject({
      ongoing: true,
      cancelLabel: 'Cancel',
    });
    cancelQdnSave('save:c');
    expect(cancel).toHaveBeenCalledTimes(1);

    failQdnSaveNotification('save:c', 'no room');
    expect(lastNotification().ongoing).toBe(false);
    expect(lastNotification().cancelLabel).toBeUndefined();
    cancelQdnSave('save:c');
    expect(cancel).toHaveBeenCalledTimes(1);

    // Saved again in a way that cannot be cancelled.
    beginQdnSaveNotification('save:c', 'clip.mp4', { stage: 'saving' });
    expect(lastNotification().ongoing).toBe(true);
    expect(lastNotification().cancelLabel).toBeUndefined();
    expect(only().cancellable).toBeFalsy();
  });

  it('follows a Q-App download into its save, on one card', () => {
    const size = 125_946_226;
    beginQappFetch('qapp-fetch:a', 'GO 3.0', size);
    vi.advanceTimersByTime(2000);
    reportQappFetchProgress('qapp-fetch:a', size / 2, size);
    vi.advanceTimersByTime(500);
    completeQappFetch('qapp-fetch:a');

    // The Q-App's SAVE_FILE carries a blob of exactly that size. Until the
    // person agrees to save it, the download stays out of sight.
    expect(claimQappFetchForSave(size)).toBe('qapp-fetch:a');
    expect(claimQappFetchForSave(size - 1)).toBeNull();
    expect(getQdnTransfers()).toHaveLength(0);
    expect(plugin.showTransferNotification).not.toHaveBeenCalled();

    continueQdnSaveNotification('qapp-fetch:a', 'GO 3.0 v0.0.11.apk');
    expect(only()).toMatchObject({
      id: 'qapp-fetch:a',
      filename: 'GO 3.0 v0.0.11.apk',
      stage: 'saving',
      minimized: false,
    });
    expect(lastNotification()).toMatchObject({
      transferId: 'qapp-fetch:a',
      ongoing: true,
    });
    vi.advanceTimersByTime(2000);
    reportQdnTransferProgress('qapp-fetch:a', size, size);
    vi.advanceTimersByTime(500);
    expect(only()).toMatchObject({ stage: 'saving', percent: 100 });

    setGoVisible(false);
    finishQdnSaveNotification('qapp-fetch:a', 'Documents/Qortal Go/Apps', {
      uri: 'content://media/external_primary/file/9',
      mimeType: 'application/zip',
    });
    // An .apk is listed as saved, but GO does not open or install it.
    expect(only()).toMatchObject({
      stage: 'saved',
      location: 'Documents/Qortal Go/Apps',
      mimeType: 'application/zip',
    });
    expect(only().uri).toBeUndefined();
    // GO was in the background, so the phone pops it up.
    expect(lastNotification()).toMatchObject({
      transferId: 'qapp-fetch:a',
      alert: true,
      ongoing: false,
    });
    expect(lastNotification().openUri).toBeUndefined();

    // The card goes after a while; the panel keeps it as saved.
    vi.advanceTimersByTime(13_000);
    expect(getQdnTransfers()).toHaveLength(0);
    expect(getSavedQdnFiles()).toMatchObject([
      {
        filename: 'GO 3.0 v0.0.11.apk',
        location: 'Documents/Qortal Go/Apps',
        seen: false,
      },
    ]);
  });

  it('does not pop up on the phone while GO is on screen', () => {
    beginQdnSaveNotification('save:1', 'photo.jpg', { stage: 'saving' });
    finishQdnSaveNotification('save:1', 'Documents/Qortal Go/Images', {
      uri: 'content://media/external_primary/file/3',
      mimeType: 'image/jpeg',
    });
    expect(lastNotification()).toMatchObject({
      alert: false,
      openUri: 'content://media/external_primary/file/3',
    });
  });

  it('sends a hidden card to the panel, not to the phone', () => {
    beginQdnSaveNotification('save:e', 'GO 3.0 v0.0.11.apk', {
      stage: 'saving',
    });
    vi.advanceTimersByTime(2000);
    reportQdnTransferProgress('save:e', 400, 1000);
    const posted = plugin.showTransferNotification.mock.calls.length;

    minimizeQdnTransfer('save:e');
    expect(only().minimized).toBe(true);
    expect(plugin.showTransferNotification.mock.calls.length).toBe(posted);
    // The bell counts it while it runs.
    expect(unseen()).toBe(1);
  });

  it('keeps saved files for the panel until they are removed', () => {
    beginQdnSaveNotification('save:3', 'GO 3.0 v0.0.11.apk', {
      stage: 'saving',
    });
    finishQdnSaveNotification('save:3', 'Documents/Qortal Go/Apps', {
      uri: 'content://media/external_primary/file/5',
    });
    expect(lastNotification().actionLabel).toBeUndefined();
    expect(lastNotification().openUri).toBeUndefined();
    expect(unseen()).toBe(1);
    expect(localStorage.getItem('qortal-go:saved-files:v1')).toContain(
      'GO 3.0 v0.0.11.apk'
    );

    // Saving the same file again replaces its entry.
    beginQdnSaveNotification('save:4', 'GO 3.0 v0.0.11.apk', {
      stage: 'saving',
    });
    finishQdnSaveNotification('save:4', 'Documents/Qortal Go/Apps', {
      uri: 'content://media/external_primary/file/5',
    });
    expect(getSavedQdnFiles()).toHaveLength(1);

    markSavedQdnFilesSeen();
    expect(unseen()).toBe(0);
    removeSavedQdnFile(getSavedQdnFiles()[0].id);
    expect(getSavedQdnFiles()).toHaveLength(0);
    expect(localStorage.getItem('qortal-go:saved-files:v1')).toBe('[]');
  });

  it('lists a file saved beside an earlier one of its name', () => {
    const save = (id: string, file: { uri: string; filename: string }) => {
      beginQdnSaveNotification(id, 'image.png', { stage: 'saving' });
      finishQdnSaveNotification(id, 'Documents/Qortal Go/Images', file);
    };
    save('save:7', { uri: 'content://media/7', filename: 'image.png' });
    save('save:8', { uri: 'content://media/8', filename: 'image (1).png' });

    expect(getSavedQdnFiles()).toMatchObject([
      { filename: 'image (1).png', uri: 'content://media/8' },
      { filename: 'image.png', uri: 'content://media/7' },
    ]);
    expect(getQdnTransfers()[1]).toMatchObject({
      id: 'save:8',
      filename: 'image (1).png',
    });
    expect(lastNotification().title).toBe('image (1).png saved');
  });

  it('clears saved files from the panel into the history', () => {
    for (const [id, name] of [
      ['save:5', 'a.pdf'],
      ['save:6', 'b.pdf'],
    ]) {
      beginQdnSaveNotification(id, name, { stage: 'saving' });
      finishQdnSaveNotification(id, 'Documents/Qortal Go/Docs', {
        uri: `content://media/external_primary/file/${id}`,
      });
    }
    expect(unseen()).toBe(2);

    // One swipe: that file leaves the panel only.
    const [newest] = getSavedQdnFiles();
    hideSavedQdnFilesFromPanel(newest.id);
    expect(getSavedQdnFiles()).toHaveLength(2);
    expect(
      getPanelSavedQdnFiles(getSavedQdnFiles()).map((f) => f.filename)
    ).toEqual(['a.pdf']);
    expect(unseen()).toBe(1);

    // Clear all: the rest follow, still kept (and stored) for the history.
    hideSavedQdnFilesFromPanel();
    expect(getPanelSavedQdnFiles(getSavedQdnFiles())).toHaveLength(0);
    expect(getSavedQdnFiles()).toHaveLength(2);
    expect(unseen()).toBe(0);
    expect(
      JSON.parse(localStorage.getItem('qortal-go:saved-files:v1')!).every(
        (file: { hiddenFromPanel?: boolean }) => file.hiddenFromPanel
      )
    ).toBe(true);
  });

  // Opening a Q-App that loads songs or videos put a "Downloading" card over
  // it and in the tray, then in the bell, for files nobody was saving.
  it("keeps a Q-App's own downloads out of sight", () => {
    const changes = vi.fn();
    const unsubscribe = subscribeQdnTransfers(changes);
    beginQappFetch('qapp-fetch:b', 'clip', 8_000_000);
    vi.advanceTimersByTime(2000);
    reportQappFetchProgress('qapp-fetch:b', 4_000_000, 8_000_000);
    completeQappFetch('qapp-fetch:b');
    vi.advanceTimersByTime(1000);

    expect(getQdnTransfers()).toHaveLength(0);
    expect(unseen()).toBe(0);
    expect(changes).not.toHaveBeenCalled();
    expect(plugin.showTransferNotification).not.toHaveBeenCalled();

    // Nobody saves it: it goes as quietly as it came.
    vi.advanceTimersByTime(21_000);
    expect(claimQappFetchForSave(8_000_000)).toBeNull();
    expect(changes).not.toHaveBeenCalled();
    expect(plugin.dismissTransferNotification).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('drops a failed Q-App download without a word', () => {
    beginQappFetch('qapp-fetch:n', 'clip', 8_000_000);
    failQappFetch('qapp-fetch:n');
    expect(getQdnTransfers()).toHaveLength(0);
    expect(claimQappFetchForSave(8_000_000)).toBeNull();
    expect(plugin.showTransferNotification).not.toHaveBeenCalled();
    expect(plugin.dismissTransferNotification).not.toHaveBeenCalled();
  });

  it('leaves a claimed download out of sight when the save does not go ahead', () => {
    beginQappFetch('qapp-fetch:o', 'clip', 8_000_000);
    completeQappFetch('qapp-fetch:o');
    expect(claimQappFetchForSave(8_000_000)).toBe('qapp-fetch:o');
    expect(getQdnTransfers()).toHaveLength(0);
    vi.advanceTimersByTime(5 * 60_000 + 1000);
    // Dropped, not just left claimed: the id starts afresh.
    beginQappFetch('qapp-fetch:o', 'clip', 8_000_000);
    completeQappFetch('qapp-fetch:o');
    expect(claimQappFetchForSave(8_000_000)).toBe('qapp-fetch:o');
    expect(getQdnTransfers()).toHaveLength(0);
    expect(plugin.showTransferNotification).not.toHaveBeenCalled();
  });

  // SAVE_FILE can arrive before the frame's 'done'.
  it('leaves a download claimed mid-way alone when the frame reports on', () => {
    beginQappFetch('qapp-fetch:v', 'p', 6000);
    reportQappFetchProgress('qapp-fetch:v', 3000, 6000);
    const id = claimQappFetchForSave(6000, 'clip.mp4')!;
    reportQappFetchProgress(id, 6000, 6000);
    completeQappFetch(id);
    failQappFetch(id);
    // Past the 20 s a finished download waits, inside the 5 min to answer.
    vi.advanceTimersByTime(60_000);
    declineQdnSave(id, async () => undefined);
    expect(only()).toMatchObject({
      id,
      filename: 'clip.mp4',
      stage: 'declined',
    });
  });

  // The download only knows the publisher's name. A save that fails before
  // it starts (storage refused on Android 8/9) said "Download failed —
  // Publisher" on its first and only card.
  it('names a claimed download after the file the Q-App saves', () => {
    beginQappFetch('qapp-fetch:q', 'Some Publisher', 6000);
    completeQappFetch('qapp-fetch:q');
    const id = claimQappFetchForSave(6000, '  song.m4a ')!;
    failQdnSaveNotification(id, 'no storage');
    expect(only()).toMatchObject({ filename: 'song.m4a', stage: 'failed' });
    expect(lastNotification().text).toBe('song.m4a · no storage');
  });

  it('claims a download for one save only', () => {
    beginQappFetch('qapp-fetch:r', 'p', 6000);
    completeQappFetch('qapp-fetch:r');
    expect(claimQappFetchForSave(6000, 'a.zip')).toBe('qapp-fetch:r');
    expect(claimQappFetchForSave(6000, 'a.zip')).toBeNull();
  });

  // Q-App frames share the node's origin, so any of them can post reports.
  it('lets frame reports touch only a download no save has taken over', () => {
    beginQappFetch('qapp-fetch:s', 'p', 6000);
    cancelQappFetch('qapp-fetch:s');
    expect(claimQappFetchForSave(6000)).toBeNull();

    beginQappFetch('qapp-fetch:t', 'p', 6000);
    completeQappFetch('qapp-fetch:t');
    const id = claimQappFetchForSave(6000, 'clip.mp4')!;
    cancelQappFetch(id);
    // Still there for the person's answer: a No keeps it with a Save button.
    declineQdnSave(id, async () => undefined);
    expect(only()).toMatchObject({ id, stage: 'declined' });
    continueQdnSaveNotification(id, 'clip.mp4');
    cancelQappFetch(id);
    vi.advanceTimersByTime(91_000);
    expect(only()).toMatchObject({
      id: 'qapp-fetch:t',
      filename: 'clip.mp4',
      stage: 'saving',
    });
    expect(plugin.dismissTransferNotification).not.toHaveBeenCalled();
  });

  it('ignores a second start for a download a save shows', () => {
    beginQappFetch('qapp-fetch:u', 'p', 6000);
    completeQappFetch('qapp-fetch:u');
    const id = claimQappFetchForSave(6000, 'clip.mp4')!;
    continueQdnSaveNotification(id, 'clip.mp4');

    beginQappFetch(id, 'p', 6000);
    finishQdnSaveNotification(id, 'Documents/Qortal Go/Video', {
      uri: 'content://media/external_primary/file/11',
      mimeType: 'video/mp4',
    });
    expect(only()).toMatchObject({ filename: 'clip.mp4', stage: 'saved' });
    expect(getSavedQdnFiles()[0]).toMatchObject({ filename: 'clip.mp4' });
  });

  it('shows a save that fails on a claimed download', () => {
    beginQappFetch('qapp-fetch:p', 'clip', 8_000_000);
    completeQappFetch('qapp-fetch:p');
    const id = claimQappFetchForSave(8_000_000)!;
    continueQdnSaveNotification(id, 'clip.mp4');
    failQdnSaveNotification(id, 'Disk full');
    expect(only()).toMatchObject({
      filename: 'clip.mp4',
      stage: 'failed',
      error: 'Disk full',
    });
    expect(lastNotification()).toMatchObject({ ongoing: false });
  });

  // Torq fetched a song twice (to play it, then to save it); the save carried
  // on one download and left "Downloaded, waiting for the save" on the other.
  it('drops the other downloads of a file once it is saved', () => {
    const size = 9_421_337;
    for (const id of ['qapp-fetch:play', 'qapp-fetch:save']) {
      beginQappFetch(id, 'El Sueño.m4a', size);
      completeQappFetch(id);
    }
    beginQappFetch('qapp-fetch:other', 'other.m4a', size + 1);
    completeQappFetch('qapp-fetch:other');

    const id = claimQappFetchForSave(size)!;
    expect(id).toBe('qapp-fetch:save');
    continueQdnSaveNotification(id, 'El_Sueno.m4a');
    reportQdnTransferProgress(id, size, size);
    finishQdnSaveNotification(id, 'Documents/Qortal Go/Audio', {
      uri: 'content://media/external_primary/file/7',
      mimeType: 'audio/mp4',
    });

    expect(only()).toMatchObject({ id: 'qapp-fetch:save', stage: 'saved' });
    // The play download is gone; another file's is still there to claim.
    expect(claimQappFetchForSave(size)).toBeNull();
    expect(claimQappFetchForSave(size + 1)).toBe('qapp-fetch:other');
    // Neither was ever in the tray.
    expect(plugin.dismissTransferNotification).not.toHaveBeenCalled();
  });

  it('drops a waiting download when the save brought its own copy', () => {
    beginQappFetch('qapp-fetch:i', 'song.m4a', 4_000_000);
    completeQappFetch('qapp-fetch:i');
    // A save that claimed nothing (a different size at claim time) still
    // says how big the file was.
    beginQdnSaveNotification('qdn-save:song', 'song.m4a', { stage: 'saving' });
    finishQdnSaveNotification('qdn-save:song', 'Documents/Qortal Go/Audio', {
      uri: 'content://media/external_primary/file/8',
      mimeType: 'audio/mp4',
      sizeBytes: 4_000_000,
    });
    expect(only()).toMatchObject({ id: 'qdn-save:song', stage: 'saved' });
    expect(claimQappFetchForSave(4_000_000)).toBeNull();
  });

  it('drops a Q-App download that stops reporting', () => {
    beginQappFetch('qapp-fetch:c', 'clip', 8_000_000);
    vi.advanceTimersByTime(91_000);
    expect(claimQappFetchForSave(8_000_000)).toBeNull();
  });

  it('clears the card when the save fails', () => {
    beginQappFetch('qapp-fetch:d', 'a.zip', 9_000_000);
    completeQappFetch('qapp-fetch:d');
    const id = claimQappFetchForSave(9_000_000);
    expect(id).toBe('qapp-fetch:d');
    cancelQdnSaveNotification(id!);
    expect(getQdnTransfers()).toHaveLength(0);
    // Gone, and nothing to take down in the tray: it was never there.
    expect(plugin.dismissTransferNotification).not.toHaveBeenCalled();
    beginQappFetch('qapp-fetch:d', 'a.zip', 9_000_000);
    completeQappFetch('qapp-fetch:d');
    expect(claimQappFetchForSave(9_000_000)).toBe('qapp-fetch:d');
  });

  it('keeps a declined file with a Save that needs no second answer', async () => {
    beginQappFetch('qapp-fetch:f', 'Qortal', 5000);
    completeQappFetch('qapp-fetch:f');
    const id = claimQappFetchForSave(5000, 'GO 3.0 v0.0.11.apk')!;
    const retry = vi.fn(async () => {
      continueQdnSaveNotification(id, 'GO 3.0 v0.0.11.apk');
    });

    // Its first card: named as the Q-App saves it, not after the publisher.
    declineQdnSave(id, retry);
    expect(only()).toMatchObject({
      filename: 'GO 3.0 v0.0.11.apk',
      stage: 'declined',
      minimized: false,
    });
    expect(lastNotification()).toMatchObject({ ongoing: false });

    // Off the card after a moment, still in the panel and on the bell.
    vi.advanceTimersByTime(13_000);
    expect(only()).toMatchObject({ stage: 'declined', minimized: true });
    expect(unseen()).toBe(1);

    await retryQdnSave(id);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(only()).toMatchObject({ stage: 'saving', minimized: false });
    // It no longer expires as a declined file.
    vi.advanceTimersByTime(31 * 60_000);
    expect(getQdnTransfers()).toHaveLength(1);
  });

  it('fails the card when a Save fails before the save starts', async () => {
    beginQappFetch('qapp-fetch:k', 'odd', 7000);
    completeQappFetch('qapp-fetch:k');
    const id = claimQappFetchForSave(7000)!;
    declineQdnSave(id, async () => {
      throw new Error('No MIME type');
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(retryQdnSave(id)).resolves.toBeUndefined();

    expect(only()).toMatchObject({ stage: 'failed', error: 'No MIME type' });
    expect(lastNotification()).toMatchObject({ ongoing: false });
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });

  it('leaves a card the failed save already marked as it is', async () => {
    beginQappFetch('qapp-fetch:m', 'b.zip', 8000);
    completeQappFetch('qapp-fetch:m');
    const id = claimQappFetchForSave(8000)!;
    declineQdnSave(id, async () => {
      continueQdnSaveNotification(id, 'b.zip');
      failQdnSaveNotification(id, 'Disk full');
      throw Object.assign(new Error('Disk full'), { saveReported: true });
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const shown = plugin.showTransferNotification.mock.calls.length;

    await expect(retryQdnSave(id)).resolves.toBeUndefined();

    expect(only()).toMatchObject({ stage: 'failed', error: 'Disk full' });
    // Not told twice, and not logged again (the save path already did).
    expect(plugin.showTransferNotification.mock.calls.length - shown).toBe(2);
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it('drops a declined file on dismiss, or after half an hour', () => {
    beginQappFetch('qapp-fetch:g', 'x.zip', 5000);
    completeQappFetch('qapp-fetch:g');
    declineQdnSave(claimQappFetchForSave(5000)!, async () => undefined);
    dismissQdnTransfer('qapp-fetch:g');
    expect(getQdnTransfers()).toHaveLength(0);

    beginQappFetch('qapp-fetch:h', 'y.zip', 6000);
    completeQappFetch('qapp-fetch:h');
    declineQdnSave(claimQappFetchForSave(6000)!, async () => undefined);
    vi.advanceTimersByTime(30 * 60_000 + 1000);
    expect(getQdnTransfers()).toHaveLength(0);
  });
});
