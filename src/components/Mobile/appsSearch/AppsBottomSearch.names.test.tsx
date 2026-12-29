import { render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { Provider } from 'jotai';
import { vi } from 'vitest';

vi.mock('../../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
}));
// src/test/setup.ts stubs asmcrypto out; addresses need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../goLauncher/useGoLauncher', () => ({
  useGoLauncher: () => ({ items: [] }),
}));

import { lightTheme } from '../../../styles/theme-light';
import { AppsBottomSearch } from './AppsBottomSearch';
import { describeNameSearch } from './nameSearchCases';

const ref = { current: null };

describeNameSearch('The search at the bottom of the Apps window', {
  renderBox: (store) => {
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <AppsBottomSearch
            canJump={false}
            isVisible
            openTabsRef={ref}
            pinnedRef={ref}
            scrollParent={null}
          />
        </ThemeProvider>
      </Provider>
    );
  },
});
