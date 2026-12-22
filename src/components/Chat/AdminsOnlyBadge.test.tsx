import { ThemeProvider } from '@mui/material/styles';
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
import { darkTheme } from '../../styles/theme-dark';
import { lightTheme } from '../../styles/theme-light';
import { AdminsOnlyBadge } from './AdminsOnlyBadge';

const TOOLTIP = "Only the group's admins can read this";

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('AdminsOnlyBadge', () => {
  it.each(['message', 'chip'] as const)(
    'the %s variant says "Admins only" and who can read it',
    (variant) => {
      render(<AdminsOnlyBadge variant={variant} />);
      const badge = screen.getByTestId('admins-only-badge');
      expect(badge).toHaveTextContent('Admins only');
      expect(badge.getAttribute('aria-label')).toBe(TOOLTIP);
    }
  );

  it('the channel variant is the shield alone, named for screen readers', () => {
    render(<AdminsOnlyBadge variant="channel" />);
    expect(screen.getByRole('img', { name: TOOLTIP })).toBeTruthy();
    expect(screen.getByTestId('admins-only-badge').textContent).toBe('');
  });

  it('takes the warning colour of the theme in light and dark', () => {
    for (const theme of [lightTheme, darkTheme]) {
      const { unmount } = render(
        <ThemeProvider theme={theme}>
          <AdminsOnlyBadge variant="message" />
        </ThemeProvider>
      );
      expect(screen.getByTestId('admins-only-badge')).toHaveStyle({
        color: theme.palette.warning.main,
      });
      unmount();
    }
  });
});

// Holding the mark on a phone explains it. The hold is the mark's own: the
// message row or menu around it gets neither the touch nor Android's own
// long-press context menu, nor the click that follows. A tap, and a mouse's
// right click, still go to what is around it.
describe('holding AdminsOnlyBadge', () => {
  const finger = { touches: [{ clientX: 10, clientY: 10 }] };

  const renderInRow = (variant: 'message' | 'channel' | 'chip') => {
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
        <AdminsOnlyBadge variant={variant} />
      </div>
    );
    return { badge: screen.getByTestId('admins-only-badge'), row };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each(['message', 'channel', 'chip'] as const)(
    'the %s variant says who can read it, and the row keeps out of it',
    (variant) => {
      const { badge, row } = renderInRow(variant);
      fireEvent.touchStart(badge, finger);
      expect(row.touchStart).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(460);
      });
      expect(screen.getByRole('tooltip')).toHaveTextContent(TOOLTIP);
      // Android's own long-press menu, then the lift and its click.
      fireEvent.contextMenu(badge);
      fireEvent.touchEnd(badge);
      fireEvent.click(badge);
      expect(row.contextMenu).not.toHaveBeenCalled();
      expect(row.click).not.toHaveBeenCalled();
      // It goes a moment after the finger lifts.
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
    const { badge, row } = renderInRow('message');
    fireEvent.touchStart(badge, finger);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    fireEvent.touchEnd(badge);
    fireEvent.click(badge);
    expect(row.click).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('leaves a finger that scrolls away to the list', () => {
    const { badge } = renderInRow('channel');
    fireEvent.touchStart(badge, finger);
    fireEvent.touchMove(badge, { touches: [{ clientX: 10, clientY: 60 }] });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it("leaves a mouse's right click to the row's menu", () => {
    const { badge, row } = renderInRow('message');
    fireEvent.contextMenu(badge);
    expect(row.contextMenu).toHaveBeenCalledTimes(1);
  });
});
