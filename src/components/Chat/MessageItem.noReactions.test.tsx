import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import i18n from '../../i18n/i18n';
import { DOUBLE_TAP_WINDOW_MS, MessageItem } from './MessageItem';
import { resetReactionPrefsCache } from './reactionPreferences';

// A chat that passes no reaction handler (a member in a channel where only
// admins write) offers no way to react: no quick reactions, no emoji picker,
// no double tap and no chip toggle. Reactions already there stay visible and
// a tap on one shows who reacted.
vi.mock('../../App', async () => {
  const { createContext: create } = await import('react');
  return {
    QORTAL_APP_CONTEXT: create({
      getIndividualUserInfo: async () => null,
    }),
    getBaseApiReact: () => '',
  };
});
vi.mock('../../hooks/usePresence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/usePresence')>()),
  useStatus: () => 'offline',
}));
vi.mock('./MessageDisplay', () => ({
  MessageDisplay: () => <div data-testid="message-display">hello</div>,
}));
vi.mock('../Embeds/Embed', () => ({ Embed: () => null }));
vi.mock('../ReactionPicker', () => ({
  ReactionPicker: () => <span data-testid="reaction-picker" />,
}));
vi.mock('./ReticulumImageViewer', () => ({ ReticulumImageViewer: () => null }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));

const ME = 'QMeAddress';
const PEER = 'QPeerAddress';

const post = () => ({
  id: 'event-1',
  eventId: 'event-1',
  signature: 'event-1',
  timestamp: Date.now(),
  sender: PEER,
  senderAddress: PEER,
  senderName: 'peer',
  text: '<p>hello</p>',
  message: '<p>hello</p>',
  messageText: 'hello',
  reticulumChat: true,
});

const renderItem = (props: Record<string, unknown> = {}) =>
  render(
    <MessageItem
      {...({
        handleReaction: undefined,
        isLast: false,
        isPrivate: false,
        message: post(),
        myAddress: ME,
        onDelete: vi.fn(),
        onEdit: vi.fn(),
        onReply: vi.fn(),
        onSeen: vi.fn(),
        reactions: { '👍': [{ sender: PEER, senderName: 'peer' }] },
        reticulumChatEnabled: true,
        ...props,
      } as any)}
    />
  );

const setViewport = (phone: boolean, width: number) => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
    writable: true,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: phone && query.includes('max-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

const row = (container: HTMLElement) =>
  container.querySelector('.message-item-row') as HTMLElement;

const reactionChip = () =>
  screen.getByText('👍', { selector: 'span' }).closest('button');

const waitOutDoubleTap = () =>
  act(
    () =>
      new Promise<void>((resolve) =>
        setTimeout(resolve, DOUBLE_TAP_WINDOW_MS + 30)
      )
  );

describe('MessageItem without a reaction handler', () => {
  const originalMatchMedia = window.matchMedia;
  const originalInnerWidth = window.innerWidth;

  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });

  beforeEach(() => {
    document.body.innerHTML = '';
    window.localStorage.clear();
    resetReactionPrefsCache();
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: originalInnerWidth,
      writable: true,
    });
  });

  describe('on a phone', () => {
    beforeEach(() => setViewport(true, 360));

    it('opens the tap popup without the quick reactions pill', async () => {
      const { container } = renderItem();
      fireEvent.click(row(container), { clientX: 120, clientY: 300 });
      await waitOutDoubleTap();
      expect(screen.getByRole('menu')).toBeInTheDocument();
      expect(
        screen.queryByRole('group', { name: 'Quick reactions' })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /react with/i })
      ).not.toBeInTheDocument();
    });

    it('treats a double tap as two taps, not a reaction', async () => {
      const { container } = renderItem();
      fireEvent.click(row(container), { clientX: 120, clientY: 300 });
      fireEvent.click(row(container), { clientX: 120, clientY: 300 });
      await waitOutDoubleTap();
      // A double tap would have reacted without a popup; here a tap opens it.
      expect(screen.getByRole('menu')).toBeInTheDocument();
    });

    it('keeps the reactions visible and shows who reacted on a tap', () => {
      renderItem();
      const chip = reactionChip();
      expect(chip).toBeInTheDocument();
      fireEvent.click(chip);
      expect(
        screen.getByText('peer', { selector: '.MuiListItemText-primary' })
      ).toBeInTheDocument();
    });
  });

  describe('on desktop', () => {
    beforeEach(() => setViewport(false, 1280));

    it('shows no quick reactions or emoji picker in the hover toolbar', () => {
      const { container } = renderItem();
      const toolbar = container.querySelector('.message-item-toolbar');
      expect(toolbar).not.toBeNull();
      expect(
        screen.queryByRole('button', { name: /react with/i })
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('reaction-picker')).not.toBeInTheDocument();
    });

    it('shows no quick reactions in the message menu', () => {
      const { container } = renderItem();
      fireEvent.contextMenu(row(container), { clientX: 20, clientY: 20 });
      expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(0);
      expect(
        screen.queryByRole('group', { name: 'Quick reactions' })
      ).not.toBeInTheDocument();
    });

    it('still offers quick reactions when a handler is passed', () => {
      const handleReaction = vi.fn();
      const { container } = renderItem({ handleReaction });
      expect(
        container.querySelectorAll('.message-item-toolbar button').length
      ).toBeGreaterThan(1);
      expect(screen.getByTestId('reaction-picker')).toBeInTheDocument();
      fireEvent.click(reactionChip());
      expect(handleReaction).toHaveBeenCalledWith(
        '👍',
        expect.anything(),
        true
      );
    });
  });
});
