import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { ReticulumDiscussionDialog } from './ReticulumDiscussionDialog';

// Replies come into a conversation while somebody reads it.

const ROW = 80;
const VIEW = 300;
const virtualizer = vi.hoisted(() => ({
  options: null as any,
  measurementsCache: [] as any[],
  scrollOffset: 0,
  get scrollElement() {
    return virtualizer.options.getScrollElement();
  },
  getTotalSize: () => virtualizer.options.count * 80,
  getVirtualItems: () => virtualizer.measurementsCache,
  measureElement: vi.fn(),
  scrollToIndex: vi.fn(() => {
    virtualizer.scrollElement.scrollTop = virtualizer.getTotalSize();
  }),
}));

vi.mock('@tanstack/react-virtual', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-virtual')>()),
  useVirtualizer: (options: any) => {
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
vi.mock('./TipTap', () => ({
  default: () => null,
  composerHasSendableText: () => false,
}));
vi.mock('./MessageItem', () => ({
  MessageItem: () => null,
  ReplyPreview: () => null,
}));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumMessageExpiryButton', () => ({
  ReticulumMessageExpiryButton: () => null,
}));

const message = (at: number, sender = 'Qremote') => ({
  signature: `m${at}`,
  sender,
  timestamp: at,
  message: `<p>m${at}</p>`,
});
const there = Array.from({ length: 12 }, (_, index) => message(index * 10));
const nothing = () => undefined;
const props: any = {
  canWrite: true,
  channelId: 'general',
  compressingGif: false,
  files: [],
  loading: false,
  membersWithNames: [],
  myAddress: 'Qme',
  onClose: nothing,
  onRemoveFile: nothing,
  onSelectFiles: nothing,
  onSend: async () => true,
  onTypingChange: nothing,
  open: true,
  preparingFile: false,
  selectedGroup: 7,
};
const dialog = (messages: unknown[]) => (
  <ReticulumDiscussionDialog
    {...props}
    messages={messages}
    replyCount={messages.length - 1}
  />
);

const isThread = (element: Element) =>
  element.getAttribute('data-reticulum-chat-root') === 'true';
let scrollTop = 0;
const endOf = () => virtualizer.options.count * ROW - VIEW;
const thread = () =>
  document.querySelector('[data-reticulum-chat-root="true"]') as HTMLElement;
const placeOf = (at: number) =>
  virtualizer.measurementsCache.find(({ key }) => key === `m${at}`).start -
  scrollTop;
const saved = new Map<string, PropertyDescriptor | undefined>();
const stubMetric = (
  name: string,
  get: (element: Element) => number,
  set?: (value: number) => void
) => {
  saved.set(name, Object.getOwnPropertyDescriptor(Element.prototype, name));
  Object.defineProperty(Element.prototype, name, {
    configurable: true,
    get(this: Element) {
      return isThread(this) ? get(this) : 0;
    },
    set(this: Element, value: number) {
      if (isThread(this)) set?.(value);
    },
  });
};
const frame = () =>
  act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });

describe('ReticulumDiscussionDialog: the place of who reads it', () => {
  beforeEach(() => {
    scrollTop = 0;
    virtualizer.scrollToIndex.mockClear();
    stubMetric('clientHeight', () => VIEW);
    stubMetric('scrollHeight', () => virtualizer.options.count * ROW);
    stubMetric(
      'scrollTop',
      () => scrollTop,
      (value) => {
        scrollTop = Math.max(0, Math.min(value, endOf()));
      }
    );
  });

  afterEach(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor)
        Object.defineProperty(Element.prototype, name, descriptor);
      else delete (Element.prototype as any)[name];
    }
    saved.clear();
  });

  it('opens at the last reply and goes on to a new one', async () => {
    const { rerender } = render(dialog(there));
    await frame();
    expect(scrollTop).toBe(endOf());
    rerender(dialog([...there, message(200)]));
    await frame();
    expect(scrollTop).toBe(endOf());
  });

  it('stays at the reply somebody reads further up', async () => {
    const { rerender } = render(dialog(there));
    await frame();
    scrollTop = 330;
    fireEvent.scroll(thread());
    const place = placeOf(50);

    // One missed between those above, one between those in sight, one new.
    const more = [...there, message(15), message(25), message(65)]
      .concat(message(200))
      .sort((a, b) => a.timestamp - b.timestamp);
    rerender(dialog(more));
    await frame();
    expect(placeOf(50)).toBe(place);

    // A reply of their own is where they want to be.
    const own = [...more, message(210, 'Qme')];
    rerender(dialog(own));
    await frame();
    expect(scrollTop).toBe(endOf());

    // But not once more with each that comes in above it.
    scrollTop = 330;
    fireEvent.scroll(thread());
    const placeNow = placeOf(50);
    rerender(dialog([own[0], message(5), ...own.slice(1)]));
    await frame();
    expect(placeOf(50)).toBe(placeNow);
  });
});
