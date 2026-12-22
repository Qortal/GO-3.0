import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { describe, expect, it } from 'vitest';
import '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';
import { ACCOUNT_TABS, AccountTabs } from './AccountTabs';
import { touchRules } from './touchRules';
import { ViewToggle } from './ViewToggle';

// GO: the Explorer's own small controls (sized in their own styles, which
// the window's theme can't reach) are a finger's size on a touch screen.

const renderInTheme = (ui: React.ReactElement) =>
  render(<ThemeProvider theme={darkTheme}>{ui}</ThemeProvider>);

describe('the Explorer’s controls on a touch screen', () => {
  it('makes the grid and list buttons 44 px square', () => {
    renderInTheme(
      <ViewToggle view="grid" onView={() => undefined} label="Show as" />
    );
    const group = screen.getByRole('group', { name: 'Show as' });
    expect(touchRules(group)).toMatch(/height:48px/);
    expect(touchRules(group)).toMatch(
      /\.MuiToggleButton-root[^}]*height:44px[^}]*min-width:44px[^}]*width:44px/
    );
  });

  it('makes the account tabs 44 px tall', () => {
    renderInTheme(
      <AccountTabs tabs={ACCOUNT_TABS} tab="overview" onChange={() => {}} />
    );
    const tab = screen.getByRole('tab', { name: 'Overview' });
    expect(touchRules(tab)).toMatch(/min-height:44px/);
    expect(
      touchRules(screen.getByRole('tablist').closest('.MuiTabs-root')!)
    ).toMatch(/min-height:44px/);
  });
});
