import { act, fireEvent, render, screen } from '@testing-library/react';
import { Activity } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Initialises the shared i18n instance so useTranslation resolves real strings
// rather than returning raw keys.
import '../../i18n/i18n';
import { ChatList } from './ChatList';

// Older messages put on top of the list while the reader scrolls up.

const ROW = 80;
const virtualizer = vi.hoisted(() => ({
  count: 0,
  options: null as any,
  measurementsCache: [] as unknown[],
  scrollOffset: 0,
  get scrollElement() {
    return virtualizer.options.getScrollElement();
  },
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
}));

vi.mock('@tanstack/react-virtual', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-virtual')>()),
  useVirtualizer: (options: any) => {
    virtualizer.count = options.count;
    virtualizer.options = options;
    virtualizer.measurementsCache = Array.from(
      { length: options.count },
      (_, index) => ({
        index,
        key: options.getItemKey(index),
        size: 80,
        start: index * 80,
        end: (index + 1) * 80,
      })
    );
    return virtualizer;
  },
}));

vi.mock('./MessageItem', () => ({
  // A tap goes to the message in the second row, as if it replied to it.
  MessageItem: ({ message, isScrollTarget, scrollToItem }: any) => (
    <div
      data-testid={'message-' + message.signature}
      data-target={isScrollTarget ? 'yes' : undefined}
      onClick={() => scrollToItem(1)}
    />
  ),
}));
vi.mock('./ChatOptions', () => ({ ChatOptions: () => null }));

const message = (index: number) => ({
  signature: `m${index}`,
  sender: 'Qremote',
  timestamp: index,
  messageText: `<p>m${index}</p>`,
  unread: false,
});
const messages = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => message(from + index));

const baseProps = {
  chatId: 'Qremote',
  chatReferences: {},
  handleReaction: vi.fn(),
  hasOlderMessages: true,
  myAddress: 'Qme',
  onDelete: vi.fn(),
  onEdit: vi.fn(),
  onReply: vi.fn(),
  reticulumChatEnabled: true,
  reticulumInitialHistoryReady: true,
  tempChatReferences: [],
  tempMessages: [],
};

let nextAnimationFrameId = 1;
let animationFrames = new Map<number, FrameRequestCallback>();
const flushFrames = async () => {
  for (let pass = 0; pass < 6 && animationFrames.size > 0; pass += 1) {
    const callbacks = [...animationFrames.values()];
    animationFrames.clear();
    await act(async () => {
      callbacks.forEach((callback) => callback(performance.now()));
    });
  }
};

// The viewport and the rows in it; off screen both have no height.
let scrollTop = 0;
let clientHeight = 300;
const saved = new Map<string, PropertyDescriptor | undefined>();
const stubMetric = (name: string, descriptor: PropertyDescriptor) => {
  saved.set(name, Object.getOwnPropertyDescriptor(Element.prototype, name));
  Object.defineProperty(Element.prototype, name, {
    configurable: true,
    ...descriptor,
  });
};

const viewportOf = (container: HTMLElement) =>
  container.querySelector(
    '[data-reticulum-chat-scroll-viewport="true"]'
  ) as HTMLDivElement;
const scrollUpTo = (viewport: HTMLElement, top: number) => {
  fireEvent.wheel(viewport, { deltaY: -100 });
  scrollTop = top;
  fireEvent.scroll(viewport);
};
const newMessagesButton = () =>
  screen.queryByRole('button', { name: /scroll to unread messages/i });

describe('ChatList: older messages on top', () => {
  beforeEach(() => {
    nextAnimationFrameId = 1;
    animationFrames = new Map();
    scrollTop = 0;
    clientHeight = 300;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextAnimationFrameId;
      nextAnimationFrameId += 1;
      animationFrames.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      animationFrames.delete(id);
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      }
    );
    stubMetric('clientHeight', { get: () => clientHeight });
    stubMetric('scrollHeight', {
      get: () => (clientHeight === 0 ? 0 : virtualizer.count * ROW),
    });
    stubMetric('scrollTop', {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
  });

  afterEach(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor)
        Object.defineProperty(Element.prototype, name, descriptor);
      else delete (Element.prototype as any)[name];
    }
    saved.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps the reader at their message, also when the rows come late', async () => {
    const onLoadOlder = vi.fn(async () => ({ added: 20 }));
    const props = { ...baseProps, onLoadOlder };
    const { container, rerender } = render(
      <ChatList {...props} initialMessages={messages(20, 40)} />
    );
    await flushFrames();
    const viewport = viewportOf(container);
    expect(onLoadOlder).not.toHaveBeenCalled();

    scrollUpTo(viewport, 120);
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
    // The page is in, but a slow phone has not drawn it yet.
    await flushFrames();
    expect(scrollTop).toBe(120);

    rerender(<ChatList {...props} initialMessages={messages(0, 40)} />);
    expect(scrollTop).toBe(120 + 20 * ROW);
    await flushFrames();
    expect(scrollTop).toBe(120 + 20 * ROW);
    expect(newMessagesButton()).toBeNull();

    // A message at the end is a new one, also together with older ones.
    rerender(
      <ChatList
        {...props}
        initialMessages={[message(-1), ...messages(0, 41)]}
      />
    );
    await flushFrames();
    expect(scrollTop).toBe(120 + 21 * ROW);
    expect(newMessagesButton()).toBeInTheDocument();
  });

  it('loads none while the chat opens, unless its messages leave room', async () => {
    const onLoadOlder = vi.fn(async () => ({ added: 0 }));
    const props = { ...baseProps, onLoadOlder };
    const first = render(
      <ChatList
        {...props}
        initialMessages={[]}
        hasOlderMessages={false}
        reticulumInitialHistoryReady={false}
      />
    );
    first.rerender(<ChatList {...props} initialMessages={messages(20, 40)} />);
    await flushFrames();
    expect(onLoadOlder).not.toHaveBeenCalled();
    first.unmount();

    render(<ChatList {...props} initialMessages={messages(38, 40)} />);
    await flushFrames();
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
  });

  it('fills the screen again when a parked chat shows again', async () => {
    const onLoadOlder = vi.fn(async () => ({ added: 0 }));
    const list = (mode: 'visible' | 'hidden', from: number) => (
      <Activity mode={mode}>
        <ChatList
          {...baseProps}
          onLoadOlder={onLoadOlder}
          initialMessages={messages(from, 40)}
        />
      </Activity>
    );
    const { rerender } = render(list('visible', 38));
    await flushFrames();
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
    rerender(list('visible', 20));
    await flushFrames();

    rerender(list('hidden', 20));
    await flushFrames();
    rerender(list('visible', 38));
    await flushFrames();
    expect(onLoadOlder).toHaveBeenCalledTimes(2);
  });

  it('loads none while the chat is off screen', async () => {
    clientHeight = 0;
    const onLoadOlder = vi.fn(async () => ({ added: 0 }));
    const props = { ...baseProps, onLoadOlder };
    const { rerender } = render(
      <ChatList {...props} initialMessages={messages(38, 40)} />
    );
    rerender(<ChatList {...props} initialMessages={messages(38, 41)} />);
    await flushFrames();
    expect(onLoadOlder).not.toHaveBeenCalled();
  });

  it('asks again from the very top, where a gesture moves nothing', async () => {
    const onLoadOlder = vi.fn(async () => ({ added: 0 }));
    const { container } = render(
      <ChatList
        {...baseProps}
        onLoadOlder={onLoadOlder}
        initialMessages={messages(20, 40)}
      />
    );
    await flushFrames();
    const viewport = viewportOf(container);
    scrollUpTo(viewport, 0);
    await flushFrames();
    onLoadOlder.mockClear();

    fireEvent.touchMove(viewport);
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
  });

  it('stays at the message a tapped reply led to when older ones come', async () => {
    const onLoadOlder = vi.fn(async () => ({ added: 20 }));
    const props = { ...baseProps, onLoadOlder };
    const { container, rerender } = render(
      <ChatList {...props} initialMessages={messages(20, 40)} />
    );
    await flushFrames();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    fireEvent.click(screen.getByTestId('message-m39'));
    expect(scrollTop).toBe(ROW);
    fireEvent.scroll(viewportOf(container));
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
    rerender(<ChatList {...props} initialMessages={messages(0, 40)} />);
    await flushFrames();
    // The jump looks for its row again while the rows are measured.
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(scrollTop).toBe(21 * ROW);
  });

  it('finds a search result first, and keeps it marked when older ones come', async () => {
    const onLoadOlder = vi.fn(async () => ({ added: 20 }));
    const props = {
      ...baseProps,
      onLoadOlder,
      scrollToMessageId: 'm21',
      scrollToMessageNonce: 1,
    };
    const { container, rerender } = render(
      <ChatList {...props} initialMessages={messages(20, 40)} />
    );
    const viewport = viewportOf(container);
    expect(viewport).toHaveStyle({ visibility: 'hidden' });
    fireEvent.scroll(viewport);
    expect(onLoadOlder).not.toHaveBeenCalled();
    await flushFrames();
    expect(viewport).toHaveStyle({ visibility: 'visible' });
    expect(screen.getByTestId('message-m21').dataset.target).toBe('yes');

    fireEvent.scroll(viewport);
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
    rerender(<ChatList {...props} initialMessages={messages(0, 40)} />);
    await flushFrames();
    expect(screen.getByTestId('message-m21').dataset.target).toBe('yes');
    expect(screen.getByTestId('message-m1').dataset.target).toBeUndefined();
  });
});
