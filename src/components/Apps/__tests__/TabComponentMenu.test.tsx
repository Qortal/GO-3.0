import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../utils/events', () => ({ executeEvent: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { postProcess?: string }) =>
      options?.postProcess ? `${key}|${options.postProcess}` : key,
  }),
}));

import { lightTheme } from '../../../styles/theme-light';
import TabComponent from '../TabComponent';

const renderTab = (app: Record<string, unknown>) => {
  const onCloseAll = vi.fn();
  const onDuplicate = vi.fn();
  render(
    <ThemeProvider theme={lightTheme}>
      <TabComponent
        app={{ tabId: 'tab-1', ...app }}
        isSelected={false}
        onClose={vi.fn()}
        onCloseAll={onCloseAll}
        onDuplicate={onDuplicate}
        onSelect={vi.fn()}
      />
    </ThemeProvider>
  );
  // The tab itself; its close button sits inside it.
  const [tab] = screen.getAllByRole('button');
  fireEvent.contextMenu(tab, { clientX: 10, clientY: 10 });
  return { onCloseAll, onDuplicate };
};

describe('TabComponent menu', () => {
  it('names its items in the language of the app', () => {
    const { onCloseAll } = renderTab({ name: 'Q-Mail', service: 'APP' });

    const items = screen
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(items).toEqual([
      'core:app_tab.duplicate|capitalizeFirstChar',
      'core:app_tab.close_all|capitalizeFirstChar',
    ]);

    fireEvent.click(
      screen.getByText('core:app_tab.close_all|capitalizeFirstChar')
    );
    expect(onCloseAll).toHaveBeenCalledTimes(1);
  });

  it('offers only Close All for a tab that cannot be duplicated', () => {
    renderTab({ name: 'Dev', url: 'http://localhost:5173' });

    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent)
    ).toEqual(['core:app_tab.close_all|capitalizeFirstChar']);
  });
});
