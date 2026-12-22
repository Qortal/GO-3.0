import {
  getContrastRatio,
  ThemeProvider,
  type Theme,
} from '@mui/material/styles';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { darkTheme } from '../../styles/theme-dark';
import { lightTheme } from '../../styles/theme-light';
import { chipAccent, InlineLink, StatusChip, type ChipKind } from './parts';

// A status chip takes its colour from the theme, light and dark. A kind
// with no colour of its own gets the theme's secondary text colour, as a
// transaction family with none does (txLook.tsx).

describe('status chips', () => {
  it.each<[string, Theme]>([
    ['dark', darkTheme],
    ['light', lightTheme],
  ])(
    '%s theme: a kind with no colour of its own shows in the secondary text colour',
    (_, theme) => {
      const kind = 'not_a_kind' as ChipKind;
      expect(chipAccent(theme, kind)).toBe(theme.palette.text.secondary);
      render(
        <ThemeProvider theme={theme}>
          <StatusChip kind={kind} label="A chip" />
        </ThemeProvider>
      );
      expect(screen.getByText('A chip')).toBeInTheDocument();
    }
  );
});

// A link's words read at 4.5:1 or more on every ground the Explorer draws.
describe('links', () => {
  it.each<[string, Theme]>([
    ['dark', darkTheme],
    ['light', lightTheme],
  ])(
    '%s theme: read at 4.5:1 or more on the Explorer’s grounds',
    (_, theme) => {
      render(
        <ThemeProvider theme={theme}>
          <InlineLink type="button">A link</InlineLink>
        </ThemeProvider>
      );
      const color = getComputedStyle(
        screen.getByRole('button', { name: 'A link' })
      ).color;
      const { background } = theme.palette as Theme['palette'] & {
        background: Record<string, string>;
      };
      for (const ground of ['default', 'surface', 'elevated', 'paper'])
        expect(
          getContrastRatio(color, background[ground]),
          `${color} on ${ground}`
        ).toBeGreaterThanOrEqual(4.5);
    }
  );
});
