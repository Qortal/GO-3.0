import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { FilterBar } from '../Filters';

const setUp = ({ category = 'all', status = 'all' } = {}) => {
  const onCategoryChange = vi.fn();
  const onSortChange = vi.fn();
  const onStatusChange = vi.fn();
  render(
    <ThemeProvider theme={createTheme()}>
      <FilterBar
        isMobile
        categories={[
          { id: 'GAMES', name: 'Games' },
          { id: 'MUSIC', name: 'Music' },
        ]}
        categoryCounts={{ all: 12, GAMES: 7 }}
        categoryValue={category}
        onCategoryChange={onCategoryChange}
        onSortChange={onSortChange}
        onStatusChange={onStatusChange}
        sortValue="highest_rated"
        statusValue={status as 'all'}
      />
    </ThemeProvider>
  );
  return { onCategoryChange, onSortChange, onStatusChange };
};

const field = (name: string) => {
  const found = screen
    .getAllByRole('combobox')
    .find((box) => box.textContent?.includes(name));
  if (!found) throw new Error(`no ${name}`);
  return found;
};

describe("the phone's filters of the community apps", () => {
  it('shows each with its name over the chosen value', () => {
    setUp({ category: 'GAMES' });
    expect(field('core:category')).toHaveTextContent('Games');
    expect(field('core:filter.status')).toHaveTextContent('core:filter.all');
    expect(field('core:category')).toHaveAccessibleName('core:category: Games');
  });

  it('lists the categories with how many apps each has, and marks the chosen', () => {
    const { onCategoryChange } = setUp({ category: 'GAMES' });
    fireEvent.mouseDown(field('core:category'));

    const list = screen.getByRole('listbox', { name: 'core:category' });
    const options = within(list).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringMatching(/core:filter\.all12$/),
      expect.stringMatching(/Games7$/),
      expect.stringMatching(/Music0$/),
    ]);
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(within(options[1]).getByTestId('CheckRoundedIcon')).toBeVisible();
    expect(within(options[2]).queryByTestId('CheckRoundedIcon')).toBeNull();

    fireEvent.click(options[2]);
    expect(onCategoryChange).toHaveBeenCalledWith('MUSIC');
  });

  it('sorts and filters by status, with an icon at each choice', () => {
    const { onSortChange, onStatusChange } = setUp();
    fireEvent.mouseDown(field('core:filter.sort_by'));
    const newest = screen.getByRole('option', { name: /core:sort\.newest/ });
    expect(newest.querySelector('svg')).not.toBeNull();
    fireEvent.click(newest);
    expect(onSortChange).toHaveBeenCalledWith('newest');

    fireEvent.mouseDown(field('core:filter.status'));
    fireEvent.click(
      screen.getByRole('option', { name: 'core:filter.installed' })
    );
    expect(onStatusChange).toHaveBeenCalledWith('installed');
  });
});
