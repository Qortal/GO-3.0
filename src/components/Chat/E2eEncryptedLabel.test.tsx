import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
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
import { E2eEncryptedLabel } from './E2eEncryptedLabel';

const GROUP_TOOLTIP =
  "Messages in this group are encrypted on your device. Only its members can read them. Photos and files aren't encrypted yet.";
const DM_TOOLTIP =
  "Messages in this conversation are encrypted on your device. Only the people in it can read them. Photos and files aren't encrypted yet.";

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('E2eEncryptedLabel', () => {
  it.each([
    ['group', GROUP_TOOLTIP],
    ['direct', DM_TOOLTIP],
  ] as const)(
    'a line says "End-to-end encrypted" for a %s conversation',
    (conversation, tooltip) => {
      render(<E2eEncryptedLabel conversation={conversation} variant="line" />);
      const label = screen.getByTestId('e2e-encrypted-label');
      expect(label).toHaveTextContent('End-to-end encrypted');
      expect(label.getAttribute('aria-label')).toBe(tooltip);
    }
  );

  it.each([
    ['group', GROUP_TOOLTIP],
    ['direct', DM_TOOLTIP],
  ] as const)(
    'the lock alone is named "End-to-end encrypted" (%s)',
    (conversation, tooltip) => {
      render(<E2eEncryptedLabel conversation={conversation} variant="icon" />);
      const lock = screen.getByRole('img', { name: 'End-to-end encrypted' });
      expect(lock.textContent).toBe('');
      // The tooltip's text describes it.
      expect(lock.getAttribute('title')).toBe(tooltip);
    }
  );
});

// Holding the label or the lock on a phone explains it, and the group menu
// or header button around it keeps out of the hold (the touch, Android's own
// long-press context menu and the click after it). A tap, and a mouse's
// right click, still go to what is around it.
describe('holding E2eEncryptedLabel', () => {
  const finger = { touches: [{ clientX: 10, clientY: 10 }] };

  const renderInRow = (variant: 'line' | 'icon') => {
    const row = {
      click: vi.fn(),
      contextMenu: vi.fn(),
      touchStart: vi.fn(),
    };
    render(
      <div
        onClick={row.click}
        onContextMenu={row.contextMenu}
        onTouchStart={row.touchStart}
      >
        <E2eEncryptedLabel conversation="group" variant={variant} />
      </div>
    );
    return { label: screen.getByTestId('e2e-encrypted-label'), row };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each(['line', 'icon'] as const)(
    'the %s says who can read the messages, and the row keeps out of it',
    (variant) => {
      const { label, row } = renderInRow(variant);
      fireEvent.touchStart(label, finger);
      expect(row.touchStart).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(460);
      });
      expect(screen.getByRole('tooltip')).toHaveTextContent(GROUP_TOOLTIP);
      fireEvent.contextMenu(label);
      fireEvent.touchEnd(label);
      fireEvent.click(label);
      expect(row.contextMenu).not.toHaveBeenCalled();
      expect(row.click).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(1600);
      });
      // Its closing fade.
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(screen.queryByRole('tooltip')).toBeNull();
    }
  );

  it('lets a tap through to the row, with no tooltip', () => {
    const { label, row } = renderInRow('line');
    fireEvent.touchStart(label, finger);
    fireEvent.touchEnd(label);
    fireEvent.click(label);
    expect(row.click).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it("leaves a mouse's right click to the row's menu", () => {
    const { label, row } = renderInRow('icon');
    fireEvent.contextMenu(label);
    expect(row.contextMenu).toHaveBeenCalledTimes(1);
  });
});
