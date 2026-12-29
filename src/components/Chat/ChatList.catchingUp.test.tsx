import { act, fireEvent, render, screen } from '@testing-library/react';
import { Activity } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { executeEvent } from '../../utils/events';
import { ChatList } from './ChatList';

// The messages missed while the phone was away come in, for a while.

const ROW = 80;
const VIEW = 300;
const virtualizer = vi.hoisted(() => ({
  count: 0,
  options: null as any,
  measurementsCache: [] as any[],
  scrollOffset: 0,
  get scrollElement() {
    return virtualizer.options.getScrollElement();
  },
  getTotalSize: () => virtualizer.count * 80,
  getVirtualItems: () => virtualizer.measurementsCache,
  isScrolling: false,
  getOffsetForIndex: (index: number, align: 'start' | 'end') =>
    [index * 80, align] as const,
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
  MessageItem: ({ message }: any) => (
    <div data-testid={'message-' + message.signature} />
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
const contentHeight = () => virtualizer.count * ROW;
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
const button = (name: RegExp) => screen.queryByRole('button', { name });
/** Always there, so that a screen reader says what comes into it. */
const line = () => screen.getByRole('status');

describe('ChatList: catching up', () => {
  const open = async () => {
    let props: any = { ...baseProps, initialMessages: there };
    const chat = ({ mode = 'visible', ...rest }: any) => (
      <Activity mode={mode}>
        <ChatList {...rest} />
      </Activity>
    );
    const { rerender } = render(chat(props));
    await flushFrames();
    expect(scrollTop).toBe(endOf());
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
