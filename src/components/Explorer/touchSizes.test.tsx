import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { describe, expect, it } from 'vitest';
import '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';
import { ACCOUNT_TABS, AccountTabs } from './AccountTabs';
import { TOUCH_SCREEN } from './goWindow';
import { ViewToggle } from './ViewToggle';

// GO: the Explorer's own small controls (sized in their own styles, which
// the window's theme can't reach) are a finger's size on a touch screen.

/** The CSS rules for `element`'s Emotion class inside the touch query. */
const touchRules = (element: Element) => {
  const name = Array.from(element.classList).find((item) =>
    item.startsWith('css-')
  );
  const text = Array.from(document.querySelectorAll('style'))
    .map((style) => style.textContent ?? '')
    .join('\n')
    .replace(/\s+/g, '');
  const query = TOUCH_SCREEN.replace(/\s+/g, '');
  const rules: string[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(query, from);
    if (at < 0) break;
    const end = text.indexOf('}}', at);
    const block = text.slice(at, end + 2);
    if (block.includes(`.${name}`)) rules.push(block);
    from = at + query.length;
  }
  return rules.join('\n');
};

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
