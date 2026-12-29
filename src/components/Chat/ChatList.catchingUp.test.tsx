import { act, fireEvent, render } from '@testing-library/react';
import { Activity, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { executeEvent } from '../../utils/events';
import { ChatList } from './ChatList';

// The messages missed while the phone was away come in, for a while.

const ROW = 80;
const VIEW = 300;
const virtualizer = vi.hoisted(() => ({
  options: null as any,
  measurementsCache: [] as any[],
  scrollOffset: 0,
  get scrollElement() {
    return virtualizer.options.getScrollElement();
  },
  /** Messages whose row has no height. */
  flat: new Set<string>(),
  getTotalSize: () => {
    const { measurementsCache: rows } = virtualizer;
    return rows[rows.length - 1]?.end ?? 0;
  },
  getVirtualItems: () => virtualizer.measurementsCache,
  isScrolling: false,
  getOffsetForIndex: (index: number, align: 'start' | 'end') =>
    [virtualizer.measurementsCache[index].start, align] as const,
  measureElement: vi.fn(),
  scrollToIndex: vi.fn(),
  scrollToOffset: vi.fn(),
}));

vi.mock('@tanstack/react-virtual', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-virtual')>()),
  useVirtualizer: (options: any) => {
    virtualizer.options = options;
    let start = 0;
    virtualizer.measurementsCache = Array.from(
      { length: options.count },
      (_, index) => {
        const key = options.getItemKey(index);
        const size = virtualizer.flat.has(key) ? 0 : 80;
        start += size;
        return { index, key, size, start: start - size, end: start };
      }
    );
    return virtualizer;
  },
}));

vi.mock('./MessageItem', () => ({
  MessageItem: ({ isScrollTarget, message }: any) => (
    <div
      data-divide={Boolean(message.divide)}
      data-highlighted={isScrollTarget}
      data-testid={message.signature}
    />
  ),
}));
vi.mock('./ChatOptions', () => ({ ChatOptions: () => null }));

const message = (at: number, sender = 'Qremote') => ({
  signature: `m${at}`,
  sender,
  timestamp: at,
  messageText: `<p>m${at}</p>`,
});
/** Every tenth one was there. */
const there = Array.from({ length: 20 }, (_, index) => message(index * 10));

const baseProps = {
  chatId: 'Qremote',
  chatReferences: {},
  handleReaction: vi.fn(),
  myAddress: 'Qme',
  onDelete: vi.fn(),
  onEdit: vi.fn(),
  onReply: vi.fn(),
  reticulumCatchingUp: false,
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

let scrollTop = 0;
const contentHeight = () => virtualizer.getTotalSize();
const endOf = () => contentHeight() - VIEW;
const saved = new Map<string, PropertyDescriptor | undefined>();
const stubMetric = (name: string, descriptor: PropertyDescriptor) => {
  saved.set(name, Object.getOwnPropertyDescriptor(Element.prototype, name));
  Object.defineProperty(Element.prototype, name, {
    configurable: true,
    ...descriptor,
  });
};

const viewport = () =>
  document.querySelector(
    '[data-reticulum-chat-scroll-viewport="true"]'
  ) as HTMLDivElement;
const scrollBy = (delta: number) => {
  fireEvent.wheel(viewport(), { deltaY: delta });
  viewport().scrollTop += delta;
  fireEvent.scroll(viewport());
};
/** Where a message's row is in the view. */
const placeOf = (at: number) =>
  virtualizer.measurementsCache.find(({ key }) => key === `m${at}`).start -
  scrollTop;
/** The messages so marked. */
const marked = (mark: 'divide' | 'highlighted') =>
  Array.from(document.querySelectorAll(`[data-${mark}="true"]`), (row) =>
    row.getAttribute('data-testid')
  );
/** What happens after new messages came and before they are drawn. */
let beforeDrawing = () => {};
const BeforeDrawing = () => {
  useEffect(() => beforeDrawing());
  return null;
};
const button = (name: RegExp) =>
  Array.from(document.querySelectorAll('button')).find((one) =>
    name.test(one.textContent ?? '')
  ) ?? null;
/** Always there, so that a screen reader says what comes into it. */
const line = () => document.querySelector('[role="status"]');

describe('ChatList: catching up', () => {
  const open = async (more: any = {}) => {
    let props: any = { ...baseProps, initialMessages: there, ...more };
    const chat = ({ mode = 'visible', ...rest }: any) => (
      <Activity mode={mode}>
        <ChatList {...rest} />
        <BeforeDrawing />
      </Activity>
    );
    const { rerender } = render(chat(props));
    await flushFrames();
    if (!more.reticulumUnreadCount) expect(scrollTop).toBe(endOf());
    const show = async (more: any) => {
      props = { ...props, ...more };
      rerender(chat(props));
      await flushFrames();
    };
    const add = (...added: any[]) =>
      show({ initialMessages: [...props.initialMessages, ...added] });
    return { add, show };
  };

  beforeEach(() => {
    beforeDrawing = () => {};
    virtualizer.flat.clear();
    nextAnimationFrameId = 1;
    animationFrames = new Map();
    scrollTop = 0;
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
    stubMetric('clientHeight', { get: () => VIEW });
    stubMetric('scrollHeight', { get: contentHeight });
    stubMetric('scrollTop', {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.max(0, Math.min(value, endOf()));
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
    vi.unstubAllGlobals();
  });

  it('follows new messages when nothing was missed', async () => {
    const { add } = await open();
    await add(message(191), message(192));
    expect(scrollTop).toBe(endOf());
    expect(button(/new message/i)).toBeNull();
    expect(line()).toBeEmptyDOMElement();
  });

  it('stays where the missed ones begin, and counts those below', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    expect(line()).toHaveTextContent('Getting the messages you missed…');
    const place = placeOf(180);

    // Two far above, one between the messages in sight, three below.
    await add(message(5), message(55), message(185), message(191));
    await add(message(192), message(193));
    expect(placeOf(180)).toBe(place);
    expect(button(/^3 new messages$/)).toBeInTheDocument();
    // One's own, sent from another device, is no new one.
    await add(message(194, 'Qme'));
    expect(button(/^3 new messages$/)).toBeInTheDocument();
    expect(placeOf(180)).toBe(place);
  });

  it('is not carried off by a scroll event that comes in between', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    const place = placeOf(180);
    // The view is still at the old end then.
    beforeDrawing = () => {
      viewport().dispatchEvent(new Event('scroll'));
    };
    await add(message(5), message(185), message(191));
    expect(placeOf(180)).toBe(place);
    expect(button(/^1 new message$/)).toBeInTheDocument();
  });

  it('leaves the unread line and the highlight with their messages', async () => {
    const { add, show } = await open({ reticulumUnreadCount: 3 });
    expect(marked('divide')).toEqual(['m170']);
    await show({ scrollToMessageId: 'm50' });
    expect(marked('highlighted')).toEqual(['m50']);
    await add(message(5), message(15), message(175));
    expect(marked('divide')).toEqual(['m170']);
    expect(marked('highlighted')).toEqual(['m50']);
  });

  it('counts down as they come into sight', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    await add(...Array.from({ length: 9 }, (_, i) => message(191 + i)));
    expect(button(/^9 new messages$/)).toBeInTheDocument();
    scrollBy(4 * ROW);
    expect(button(/^5 new messages$/)).toBeInTheDocument();
    scrollBy(-4 * ROW);
    expect(button(/^5 new messages$/)).toBeInTheDocument();
    scrollBy(20 * ROW);
    expect(scrollTop).toBe(endOf());
    expect(button(/new message/i)).toBeNull();

    // At the end by hand, the next ones still gather below.
    const at = scrollTop;
    await add(message(201));
    expect(scrollTop).toBe(at);
    expect(button(/^1 new message$/)).toBeInTheDocument();

    // Through: at the end again, and going along from there.
    await show({ reticulumCatchingUp: false });
    expect(scrollTop).toBe(endOf());
    await add(message(202));
    expect(scrollTop).toBe(endOf());
  });

  it('has seen all at the end, also those without a height', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    // Three pictures sent at once stand in the row of the first.
    ['m193', 'm194'].forEach((key) => virtualizer.flat.add(key));
    await add(...[191, 192, 193, 194].map((at) => message(at)));
    expect(button(/^4 new messages$/)).toBeInTheDocument();
    scrollBy(20 * ROW);
    expect(scrollTop).toBe(endOf());
    expect(button(/new message/i)).toBeNull();
  });

  it('goes along after a tap on the button, until the reader scrolls', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    await add(message(191), message(192));
    fireEvent.click(button(/^2 new messages$/)!);
    await flushFrames();
    fireEvent.scroll(viewport());
    expect(scrollTop).toBe(endOf());
    expect(button(/new message/i)).toBeNull();
    await add(message(193), message(3));
    expect(scrollTop).toBe(endOf());

    scrollBy(-120);
    const place = placeOf(191);
    await add(message(194), message(4));
    expect(placeOf(191)).toBe(place);
    expect(button(/^1 new message$/)).toBeInTheDocument();
  });

  it('goes to the end with a message of their own', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    await add(message(191), message(192));
    expect(scrollTop).toBeLessThan(endOf());
    act(() => {
      executeEvent('sent-new-message-group', {
        data: { scope: 'Qremote' },
      });
    });
    await add(message(193, 'Qme'));
    expect(scrollTop).toBe(endOf());
  });

  it('is back at the end when it is through, if they fit on the screen', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    await add(message(191), message(192), message(193));
    expect(scrollTop).toBe(endOf() - 3 * ROW);
    await show({ reticulumCatchingUp: false });
    fireEvent.scroll(viewport());
    expect(scrollTop).toBe(endOf());
    expect(line()).toBeEmptyDOMElement();
    expect(button(/new message/i)).toBeNull();
    await add(message(194));
    expect(scrollTop).toBe(endOf());
  });

  it('stays when it is through and there is more, and goes on counting', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    await add(...Array.from({ length: 9 }, (_, i) => message(191 + i)));
    const place = placeOf(180);
    await show({ reticulumCatchingUp: false });
    await add(message(201));
    expect(placeOf(180)).toBe(place);
    expect(button(/^10 new messages$/)).toBeInTheDocument();
    scrollBy(20 * ROW);
    await add(message(202));
    expect(scrollTop).toBe(endOf());
  });

  it('keeps the place and the count of a chat that was parked', async () => {
    const { add, show } = await open();
    await show({ reticulumCatchingUp: true });
    await add(...Array.from({ length: 9 }, (_, i) => message(191 + i)));
    const place = placeOf(180);
    await show({ mode: 'hidden' });
    await show({ mode: 'visible', reticulumCatchingUp: false });
    await add(message(201), message(5));
    expect(placeOf(180)).toBe(place);
    expect(button(/^10 new messages$/)).toBeInTheDocument();
  });

  it('stays when it is through, for a reader who scrolled up', async () => {
    const { add, show } = await open();
    scrollBy(-2 * ROW);
    const place = placeOf(180);
    await show({ reticulumCatchingUp: true });
    await add(message(5), message(191));
    await show({ reticulumCatchingUp: false });
    expect(placeOf(180)).toBe(place);
    expect(button(/^1 new message$/)).toBeInTheDocument();
  });
});
