import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { describe, expect, it } from 'vitest';
import '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';
import { lightTheme } from '../../styles/theme-light';
import { OngoingTransactionsWindow } from './OngoingTransactionsWindow';

/** The alpha of a CSS colour ("rgb(…)" is opaque). */
const alphaOf = (color: string) => {
  const match = /^rgba?\(([^)]+)\)$/.exec(color.trim());
  if (!match) return NaN;
  const parts = match[1].split(',').map((part) => part.trim());
  return parts.length === 4 ? Number(parts[3]) : 1;
};

describe('the ongoing transactions window', () => {
  it.each([
    ['dark', darkTheme],
    ['light', lightTheme],
  ])(
    'is opaque on the %s theme: nothing behind it shows through',
    (_name, theme) => {
      render(
        <ThemeProvider theme={theme}>
          <OngoingTransactionsWindow open onClose={() => undefined}>
            <span>list</span>
          </OngoingTransactionsWindow>
        </ThemeProvider>
      );
      const paper = screen.getByRole('dialog', {
        name: /ongoing transactions/i,
      });
      const color = getComputedStyle(paper).backgroundColor;
      expect(alphaOf(color)).toBe(1);
    }
  );
});
