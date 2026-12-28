import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_WINDOW_ANSWER_MS,
  appWaitsMs,
  beginPublishJob,
  dismissPublish,
  expandPublishWindow,
  finishPublishJob,
  forgetPublishes,
  getPublishWindowSnapshot,
  minimizePublishWindow,
  noteAppWindow,
  notePublishProgress,
  notePublishRowBytes,
  notePublishRowFailed,
  notePublishRowPublished,
  noteAppGone,
  notePublishRowStarted,
  notePublishRowsTriedAgain,
  offerToTryAgain,
  publishJobProgress,
  publishJobSecondsLeft,
  PUBLISH_WINDOW_SLOW_MS,
  PUBLISHED_LINGER_EXPANDED_MS,
  PUBLISHED_LINGER_MS,
  QDN_PUBLISH_APP_WINDOW_EVENT,
  resetPublishWindowForTests,
  tabPublishState,
  TRY_AGAIN_OFFER_MS,
  tryPublishesAgain,
  type AppWindowCommandDetail,
} from './publishJobs';

const MB = 1024 * 1024;

const commands: AppWindowCommandDetail[] = [];
const onCommand = (event: Event) =>
  commands.push((event as CustomEvent<AppWindowCommandDetail>).detail);

const begin = (bytes: number[], tabId = 'tab-1') =>
  beginPublishJob({
    tabId,
    appName: 'Q-Share',
    appService: 'APP',
    rows: bytes.map((size, index) => ({
      service: index === 0 ? 'FILE' : 'DOCUMENT',
      label: `file-${index}`,
      bytes: size,
    })),
  });

const job = (id: string) =>
  getPublishWindowSnapshot().jobs.find((item) => item.id === id)!;

describe('publish window store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetPublishWindowForTests();
    commands.length = 0;
    document.addEventListener(QDN_PUBLISH_APP_WINDOW_EVENT, onCommand);
  });

  afterEach(() => {
    document.removeEventListener(QDN_PUBLISH_APP_WINDOW_EVENT, onCommand);
    resetPublishWindowForTests();
    vi.useRealTimers();
  });

  it('leaves a small quick publish off the screen', () => {
    const id = begin([2048]);
    expect(job(id).shown).toBe(false);
    notePublishProgress(id, 0, {
      stage: 'uploading',
      sentChunks: 0,
      totalChunks: 1,
    });
    notePublishProgress(id, 0, { stage: 'processing' });
    notePublishProgress(id, 0, { stage: 'published' });
    finishPublishJob(id);
    vi.advanceTimersByTime(PUBLISH_WINDOW_SLOW_MS * 2);
    expect(getPublishWindowSnapshot().jobs).toHaveLength(0);
    expect(getPublishWindowSnapshot().view).toBe('closed');
    expect(commands).toHaveLength(0);
  });

  it('takes a big publish over at once and asks the app to hide its window', () => {
    const id = begin([40 * MB, 1200]);
    expect(job(id).shown).toBe(true);
    expect(commands).toEqual([{ tabId: 'tab-1', jobId: id, command: 'hide' }]);
    // No answer yet: nothing decided.
    expect(getPublishWindowSnapshot().view).toBe('closed');
  });

  it('opens the window where the app’s own one was hidden', () => {
    const id = begin([40 * MB]);
    noteAppWindow(id, 'hidden');
    expect(getPublishWindowSnapshot().view).toBe('expanded');
  });

  it('opens nothing when the app had no window to hide', () => {
    const id = begin([40 * MB]);
    noteAppWindow(id, 'none');
    expect(getPublishWindowSnapshot().view).toBe('minimized');
  });

  it('opens nothing when the frame never answers', () => {
    begin([40 * MB]);
    vi.advanceTimersByTime(APP_WINDOW_ANSWER_MS);
    expect(getPublishWindowSnapshot().view).toBe('minimized');
  });

  it('still opens the window for an app window that showed up late', () => {
    const id = begin([40 * MB]);
    vi.advanceTimersByTime(APP_WINDOW_ANSWER_MS);
    expect(getPublishWindowSnapshot().view).toBe('minimized');
    noteAppWindow(id, 'hidden');
    expect(getPublishWindowSnapshot().view).toBe('expanded');
  });

  it('keeps the person’s own choice over a late answer', () => {
    vi.setSystemTime(10_000);
    const id = begin([40 * MB]);
    vi.advanceTimersByTime(APP_WINDOW_ANSWER_MS);
    expandPublishWindow();
    minimizePublishWindow();
    noteAppWindow(id, 'hidden');
    expect(getPublishWindowSnapshot().view).toBe('minimized');
  });

  it('takes a small publish over once it turns out slow', () => {
    const id = begin([3000]);
    vi.advanceTimersByTime(PUBLISH_WINDOW_SLOW_MS - 1);
    expect(job(id).shown).toBe(false);
    vi.advanceTimersByTime(1);
    expect(job(id).shown).toBe(true);
    expect(commands.map((c) => c.command)).toEqual(['hide']);
  });

  it('leaves a file of a few parts off the screen at first', () => {
    const id = begin([2 * MB]);
    expect(job(id).shown).toBe(false);
    expect(commands).toHaveLength(0);
  });

  it('takes a publish over once a late-known file turns out big', () => {
    const id = begin([0]);
    notePublishRowBytes(id, 0, 30 * MB);
    expect(job(id).shown).toBe(true);
  });

  it('follows the parts of each file', () => {
    const id = begin([12 * MB, 400]);
    notePublishRowStarted(id, 0);
    expect(job(id).rows[0].state).toBe('preparing');
    notePublishProgress(id, 0, {
      stage: 'uploading',
      sentChunks: 1,
      totalChunks: 3,
    });
    expect(job(id).rows[0]).toMatchObject({
      state: 'uploading',
      sentChunks: 1,
      totalChunks: 3,
    });
    expect(publishJobProgress(job(id)).sentBytes).toBe(4 * MB);
    notePublishProgress(id, 0, { stage: 'retrying' });
    expect(job(id).rows[0].retrying).toBe(true);
    notePublishProgress(id, 0, {
      stage: 'uploading',
      sentChunks: 3,
      totalChunks: 3,
    });
    expect(job(id).rows[0].retrying).toBe(false);
    expect(publishJobProgress(job(id)).sentBytes).toBe(12 * MB);
    notePublishProgress(id, 0, { stage: 'processing' });
    notePublishRowPublished(id, 0);
    expect(job(id).rows[0].state).toBe('published');
    // A settled row ignores late news.
    notePublishProgress(id, 0, {
      stage: 'uploading',
      sentChunks: 0,
      totalChunks: 3,
    });
    expect(job(id).rows[0].state).toBe('published');
    const { fraction } = publishJobProgress(job(id));
    expect(fraction).toBeCloseTo((12 * MB) / (12 * MB + 400));
  });

  it('measures the speed and the time left', () => {
    vi.setSystemTime(0);
    const id = begin([50 * MB]);
    notePublishProgress(
      id,
      0,
      { stage: 'uploading', sentChunks: 0, totalChunks: 10 },
      0
    );
    notePublishProgress(
      id,
      0,
      { stage: 'uploading', sentChunks: 1, totalChunks: 10 },
      2_000
    );
    notePublishProgress(
      id,
      0,
      { stage: 'uploading', sentChunks: 2, totalChunks: 10 },
      4_000
    );
    // 10 MB in 4 s.
    expect(job(id).speed).toBeCloseTo((10 * MB) / 4);
    expect(publishJobSecondsLeft(job(id))).toBeCloseTo(16);
  });

  it('hands the app its window back and goes once published', () => {
    const id = begin([40 * MB]);
    noteAppWindow(id, 'hidden');
    notePublishRowPublished(id, 0);
    finishPublishJob(id);
    expect(job(id).outcome).toBe('published');
    expect(commands.map((c) => c.command)).toEqual(['hide', 'release']);
    expect(getPublishWindowSnapshot().view).toBe('expanded');
    vi.advanceTimersByTime(PUBLISHED_LINGER_MS);
    expect(getPublishWindowSnapshot().jobs).toHaveLength(0);
    expect(getPublishWindowSnapshot().view).toBe('closed');
  });

  it('leaves the open window sooner than the ring after a success', () => {
    const open = begin([40 * MB]);
    noteAppWindow(open, 'hidden');
    notePublishRowPublished(open, 0);
    finishPublishJob(open);
    vi.advanceTimersByTime(PUBLISHED_LINGER_EXPANDED_MS);
    expect(getPublishWindowSnapshot().view).toBe('closed');

    const closed = begin([40 * MB]);
    noteAppWindow(closed, 'none');
    notePublishRowPublished(closed, 0);
    finishPublishJob(closed);
    vi.advanceTimersByTime(PUBLISHED_LINGER_EXPANDED_MS);
    expect(getPublishWindowSnapshot().view).toBe('minimized');
    vi.advanceTimersByTime(PUBLISHED_LINGER_MS - PUBLISHED_LINGER_EXPANDED_MS);
    expect(getPublishWindowSnapshot().view).toBe('closed');
  });

  it('takes a frame’s answer for its own tab only', () => {
    const id = begin([40 * MB], 'tab-1');
    noteAppWindow(id, 'hidden', 'tab-2');
    expect(job(id).appWindow).toBe('unknown');
    noteAppWindow(id, 'hidden', 'tab-1');
    expect(job(id).appWindow).toBe('hidden');
  });

  it('keeps a failure on screen until dismissed', () => {
    const id = begin([40 * MB, 100]);
    noteAppWindow(id, 'none');
    notePublishRowPublished(id, 0);
    notePublishRowFailed(id, 1, 'Not enough QORT');
    finishPublishJob(id);
    expect(job(id).outcome).toBe('partial');
    expect(job(id).rows[1].error).toBe('Not enough QORT');
    vi.advanceTimersByTime(PUBLISHED_LINGER_MS * 3);
    expect(getPublishWindowSnapshot().view).toBe('minimized');
    dismissPublish(id);
    expect(getPublishWindowSnapshot().jobs).toHaveLength(0);
    expect(getPublishWindowSnapshot().view).toBe('closed');
  });

  it('marks what never settled as failed, or stopped when cancelled', () => {
    const failed = begin([40 * MB]);
    finishPublishJob(failed);
    expect(job(failed)).toMatchObject({ outcome: 'failed' });
    expect(job(failed).rows[0].state).toBe('failed');

    const stopped = begin([40 * MB]);
    finishPublishJob(stopped, { aborted: true });
    expect(job(stopped)).toMatchObject({ outcome: 'cancelled' });
    expect(job(stopped).rows[0].state).toBe('cancelled');
  });

  it('dismisses only what is over', () => {
    const done = begin([40 * MB]);
    finishPublishJob(done);
    const running = begin([40 * MB], 'tab-2');
    dismissPublish(running);
    dismissPublish(done);
    expect(getPublishWindowSnapshot().jobs.map((item) => item.id)).toEqual([
      running,
    ]);
  });

  it('forgets all of them when the account signs out', async () => {
    const failed = begin([40 * MB]);
    noteAppWindow(failed, 'hidden');
    notePublishRowFailed(failed, 0, 'refused');
    const answer = offerToTryAgain(failed);
    const running = begin([40 * MB], 'tab-2');
    forgetPublishes();
    expect(getPublishWindowSnapshot()).toEqual({ jobs: [], view: 'closed' });
    await expect(answer).resolves.toBe(false);
    // What still comes in for them changes nothing.
    noteAppGone('tab-1');
    notePublishRowFailed(running, 0, 'no key');
    finishPublishJob(failed);
    finishPublishJob(running);
    expect(getPublishWindowSnapshot()).toEqual({ jobs: [], view: 'closed' });
  });

  it('keeps nothing about a tab for the next time it is open', () => {
    const failed = begin([900]);
    notePublishRowFailed(failed, 0, 'refused');
    finishPublishJob(failed);
    expect(tabPublishState('tab-1')).toBe('unfinished');
    // Nothing is listed by then.
    forgetPublishes();
    expect(tabPublishState('tab-1')).toBe('none');

    const running = begin([40 * MB], 'tab-2');
    forgetPublishes();
    expect(tabPublishState('tab-2')).toBe('none');
    finishPublishJob(running);
    expect(tabPublishState('tab-2')).toBe('none');
  });

  it('is the same failure when nobody tries it again', async () => {
    const id = begin([40 * MB]);
    noteAppWindow(id, 'none');
    notePublishRowFailed(id, 0, 'refused');
    const answer = offerToTryAgain(id, 1_000);
    noteAppGone('tab-1');
    await answer;
    finishPublishJob(id, {}, 5_000);
    expect(job(id).finishedAt).toBe(1_000);
  });

  describe('what failed, and can be tried again', () => {
    /** A publish of two, the second of which the node refused. */
    const beginAndFail = () => {
      const id = begin([40 * MB, 900]);
      noteAppWindow(id, 'hidden');
      notePublishRowPublished(id, 0);
      notePublishRowFailed(id, 1, 'refused');
      return id;
    };

    it('waits for the person while the app does', async () => {
      const id = beginAndFail();
      const answer = offerToTryAgain(id);
      expect(job(id)).toMatchObject({ outcome: 'partial', canTryAgain: true });
      // The app's own window stays hidden: the publish is not over.
      expect(commands.map(({ command }) => command)).toEqual(['hide']);

      tryPublishesAgain();
      await expect(answer).resolves.toBe(true);
      notePublishRowsTriedAgain(id, [1]);
      expect(job(id)).toMatchObject({ outcome: 'running', canTryAgain: false });
      expect(job(id).rows.map(({ state }) => state)).toEqual([
        'published',
        'waiting',
      ]);
      expect(job(id).rows[1]).toMatchObject({ retrying: true });

      notePublishRowStarted(id, 1);
      expect(job(id).rows[1]).toMatchObject({
        error: null,
        retrying: false,
        state: 'preparing',
      });
      notePublishRowPublished(id, 1);
      finishPublishJob(id);
      expect(job(id).outcome).toBe('published');
      expect(commands.map(({ command }) => command)).toEqual([
        'hide',
        'release',
      ]);
    });

    it('gives the app its answer and its window when dismissed', async () => {
      const id = beginAndFail();
      const answer = offerToTryAgain(id);
      dismissPublish(id);
      await expect(answer).resolves.toBe(false);
      finishPublishJob(id);
      expect(getPublishWindowSnapshot()).toEqual({ jobs: [], view: 'closed' });
      expect(commands.map(({ command }) => command)).toEqual([
        'hide',
        'release',
      ]);
    });

    it('keeps waiting while it is minimized', () => {
      const id = beginAndFail();
      void offerToTryAgain(id);
      minimizePublishWindow();
      expect(getPublishWindowSnapshot().view).toBe('minimized');
      expect(job(id).canTryAgain).toBe(true);
    });

    it('ends the offer after half an hour, and keeps the failure in view', async () => {
      const id = beginAndFail();
      const answer = offerToTryAgain(id);
      vi.advanceTimersByTime(TRY_AGAIN_OFFER_MS);
      await expect(answer).resolves.toBe(false);
      finishPublishJob(id);
      expect(job(id)).toMatchObject({ outcome: 'partial', canTryAgain: false });
      expect(commands[commands.length - 1].command).toBe('release');
    });

    it('offers nothing once the app has given up on its request', async () => {
      const id = beginAndFail();
      vi.advanceTimersByTime(appWaitsMs('one', 1));
      await expect(offerToTryAgain(id)).resolves.toBe(false);
    });

    it('waits no longer than an app does: 20 minutes for each of several', () => {
      const minutes = (ms: number) => ms / 60_000;
      expect(minutes(appWaitsMs('one', 1))).toBe(50);
      expect(minutes(appWaitsMs('several', 1))).toBe(15);
      expect(minutes(appWaitsMs('several', 2))).toBe(35);
      expect(minutes(appWaitsMs('several', 30))).toBe(50);
    });

    it('still says why when the next try never starts', async () => {
      const id = beginAndFail();
      const answer = offerToTryAgain(id);
      tryPublishesAgain();
      await answer;
      notePublishRowsTriedAgain(id, [1]);
      // Another account is in use by now, so nothing is sent.
      finishPublishJob(id);
      expect(job(id).rows[1]).toMatchObject({
        error: 'refused',
        state: 'failed',
      });
    });

    it('says "trying again" for no file once the first one is under way', () => {
      const id = begin([40 * MB, 40 * MB]);
      notePublishRowFailed(id, 0, 'refused');
      notePublishRowFailed(id, 1, 'refused');
      notePublishRowsTriedAgain(id, [0, 1]);
      notePublishRowStarted(id, 0);
      expect(job(id).rows.map(({ retrying }) => retrying)).toEqual([
        false,
        false,
      ]);
    });

    it('opens in place of a window the app drew after it failed', () => {
      const id = begin([40 * MB]);
      notePublishRowFailed(id, 0, 'refused');
      void offerToTryAgain(id);
      expect(getPublishWindowSnapshot().view).toBe('minimized');
      noteAppWindow(id, 'hidden');
      expect(getPublishWindowSnapshot().view).toBe('expanded');
    });

    it('offers nothing for an app whose tab was closed', async () => {
      const id = beginAndFail();
      const answer = offerToTryAgain(id);
      noteAppGone(job(id).tabId);
      await expect(answer).resolves.toBe(false);
      finishPublishJob(id);
      // What happened stays in view.
      expect(job(id)).toMatchObject({ outcome: 'partial', canTryAgain: false });

      const next = begin([40 * MB]);
      noteAppGone(job(next).tabId);
      notePublishRowFailed(next, 0, 'refused');
      await expect(offerToTryAgain(next)).resolves.toBe(false);
    });

    it('leaves a publish it does not show to its app', async () => {
      const id = begin([900]);
      notePublishRowFailed(id, 0, 'refused');
      await expect(offerToTryAgain(id)).resolves.toBe(false);
    });
  });

  it('says when a file waits for a block', () => {
    const id = begin([40 * MB]);
    notePublishProgress(id, 0, { stage: 'processing' });
    notePublishProgress(id, 0, { stage: 'waiting-for-block' });
    expect(job(id).rows[0]).toMatchObject({
      state: 'processing',
      waitingForBlock: true,
    });
    notePublishProgress(id, 0, { stage: 'published' });
    expect(job(id).rows[0]).toMatchObject({
      state: 'published',
      waitingForBlock: false,
    });
  });

  it('does not open or close a window with nothing in it', () => {
    expandPublishWindow();
    minimizePublishWindow();
    expect(getPublishWindowSnapshot().view).toBe('closed');
  });
});
