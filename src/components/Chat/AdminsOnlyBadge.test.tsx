import { ThemeProvider } from '@mui/material/styles';
import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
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
