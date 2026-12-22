import { Profiler } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Virtualizer, type VirtualizerOptions } from '@tanstack/react-virtual';
// Initialises the shared i18n instance so useTranslation resolves real strings
// rather than returning raw keys.
import '../../i18n/i18n';
import { ChatList } from './ChatList';

// ChatList draws a row's resize at once (flushSync), before the frame with
// the rows shifted is painted. The phone's chat pane hidden on Back to the
// chat list puts the rows under display:none, where each one measures 0 in
// the observer pass of that frame: that must not count as a resize.
// ChatList's own measuring and redraw are run here by a real TanStack
// Virtualizer; the one ChatList renders with is a stand-in, as in the other
// ChatList tests, so the Back sequence itself (the list dropping to 0 high,
// its rows unmounting) is not run here.

type ChatListVirtualizerOptions = VirtualizerOptions<
  HTMLDivElement,
  HTMLDivElement
>;

const virtualizer = vi.hoisted(() => ({
  count: 0,
  getTotalSize: () => virtualizer.count * 80,
  getVirtualItems: () =>
    Array.from({ length: virtualizer.count }, (_, index) => ({
      index,
      key: index,
      size: 80,
      start: index * 80,
    })),
  isScrolling: false,
  getOffsetForIndex: vi.fn(
    (index: number, align: 'start' | 'end') => [index * 80, align] as const
  ),
  measureElement: vi.fn(),
  scrollToIndex: vi.fn(),
  scrollToOffset: vi.fn(),
  options: null as null | {
    measureElement: ChatListVirtualizerOptions['measureElement'];
    onChange: ChatListVirtualizerOptions['onChange'];
  },
}));

vi.mock('@tanstack/react-virtual', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-virtual')>()),
  useVirtualizer: (options: {
    count: number;
    measureElement: ChatListVirtualizerOptions['measureElement'];
    onChange: ChatListVirtualizerOptions['onChange'];
  }) => {
    virtualizer.count = options.count;
    virtualizer.options = options;
    return virtualizer;
  },
}));

vi.mock('./MessageItem', () => ({
  MessageItem: ({ message }: { message: { signature?: string } }) => (
    <div data-testid={'message-' + message.signature} />
  ),
}));

vi.mock('./ChatOptions', () => ({
  ChatOptions: () => null,
}));

const message = (signature: string) => ({
  signature,
  id: signature,
  message: signature,
  messageText: signature,
  sender: 'Qremote',
  timestamp: Number(signature.replace(/\D/g, '')) || 1,
});

const baseProps = {
  chatReferences: {},
  handleReaction: vi.fn(),
  initialMessages: [],
  myAddress: 'Qme',
  onDelete: vi.fn(),
  onEdit: vi.fn(),
  onReply: vi.fn(),
  reticulumChatEnabled: true,
  reticulumInitialHistoryReady: true,
  reticulumUnreadCount: 0,
  reticulumViewActive: true,
  tempChatReferences: [],
  tempMessages: [],
};

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly targets = new Set<Element>();
  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(target: Element): void {
    this.targets.add(target);
  }
  unobserve(target: Element): void {
    this.targets.delete(target);
  }
  disconnect(): void {
    this.targets.clear();
  }
}

/** What the browser reports for `row`: its height and whether it has a box. */
const layOut = (row: HTMLElement, height: number, shown: boolean) => {
  const rect = { height, width: 320, top: 0, left: 0, bottom: height };
  row.getBoundingClientRect = () => rect as DOMRect;
  row.getClientRects = () => (shown ? [rect] : []) as unknown as DOMRectList;
};

/** The row observer's report of `height` for each row. */
const report = (rows: HTMLElement[], height: number) => {
  const observer = FakeResizeObserver.instances.find((candidate) =>
    rows.every((row) => candidate.targets.has(row))
  );
  if (!observer) throw new Error('rows are not observed');
  observer.callback(
    rows.map(
      (target) =>
        ({
          target,
          borderBoxSize: [{ blockSize: height, inlineSize: 320 }],
        }) as unknown as ResizeObserverEntry
    ),
    observer as unknown as ResizeObserver
  );
};

let nextAnimationFrameId = 1;
let animationFrames = new Map<number, FrameRequestCallback>();

const flushPositioning = async () => {
  for (let pass = 0; pass < 6 && animationFrames.size > 0; pass += 1) {
    const callbacks = [...animationFrames.values()];
    animationFrames.clear();
    await act(async () => {
      callbacks.forEach((callback) => callback(performance.now()));
    });
  }
};

// TanStack takes ResizeObserver from the scroller's window, which under
// jsdom need not be globalThis.
const view = document.defaultView as unknown as Record<string, unknown>;
const viewResizeObserver = view.ResizeObserver;

describe('ChatList rows out of the layout', () => {
  beforeEach(() => {
    vi.useRealTimers();
    FakeResizeObserver.instances = [];
    nextAnimationFrameId = 1;
    animationFrames = new Map();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextAnimationFrameId;
      nextAnimationFrameId += 1;
      animationFrames.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      animationFrames.delete(id);
    });
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    view.ResizeObserver = FakeResizeObserver;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    view.ResizeObserver = viewResizeObserver;
  });

  it('draws nothing when its rows are hidden and shown, and a real resize at once', async () => {
    const commits = vi.fn();
    render(
      <Profiler id="chat-list" onRender={commits}>
        <ChatList
          {...baseProps}
          chatId="group-1:general"
          initialMessages={[message('m1'), message('m2'), message('m3')]}
        />
      </Profiler>
    );
    await flushPositioning();
    const options = virtualizer.options;
    if (!options) throw new Error('ChatList made no virtualizer');

    const scroller = document.createElement('div');
    document.body.appendChild(scroller);
    const scrollToFn = vi.fn();
    const list = new Virtualizer<HTMLDivElement, HTMLDivElement>({
      count: 3,
      estimateSize: () => 80,
      getItemKey: (index) => index,
      getScrollElement: () => scroller,
      observeElementRect: (_instance, notify) => {
        notify({ width: 320, height: 200 });
        return () => {};
      },
      // Read further down than the first rows, so a size change of those
      // would also correct the scroll position.
      observeElementOffset: (_instance, notify) => {
        notify(100, false);
        return () => {};
      },
      scrollToFn,
      measureElement: options.measureElement,
      onChange: options.onChange,
    });
    list._willUpdate();
    list.getTotalSize();
    const rows = [0, 1, 2].map((index) => {
      const row = document.createElement('div');
      row.setAttribute('data-index', String(index));
      scroller.appendChild(row);
      layOut(row, 60, true);
      // As the row's ref does when it mounts.
      list.measureElement(row);
      return row;
    });
    // The observer's first report, with nothing new in it.
    report(rows, 60);
    await act(async () => {});
    expect(list.getTotalSize()).toBe(180);
    commits.mockClear();
    scrollToFn.mockClear();

    // Behind the chat list: the rows have no box and report 0.
    rows.forEach((row) => layOut(row, 0, false));
    act(() => {
      report(rows, 0);
      // Anything else the virtualizer reports in the same task (a scroll, a
      // new range) is no row resize either.
      options.onChange?.(list, false);
    });
    expect(commits).not.toHaveBeenCalled();
    expect(scrollToFn).not.toHaveBeenCalled();
    expect(list.getTotalSize()).toBe(180);

    // Shown again, as they were.
    rows.forEach((row) => layOut(row, 60, true));
    act(() => {
      rows.forEach((row) => list.measureElement(row));
      report(rows, 60);
    });
    expect(commits).not.toHaveBeenCalled();
    expect(scrollToFn).not.toHaveBeenCalled();

    // A row that really grew is still drawn before the next frame: the
    // render happens inside the observer's report.
    layOut(rows[1], 90, true);
    let commitsInReport = 0;
    act(() => {
      report([rows[1]], 90);
      commitsInReport = commits.mock.calls.length;
    });
    expect(commitsInReport).toBeGreaterThan(0);
    expect(list.getTotalSize()).toBe(210);
  });
});
