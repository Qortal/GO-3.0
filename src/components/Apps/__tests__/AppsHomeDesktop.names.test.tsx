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
vi.mock('../../Mobile/goLauncher/useGoLauncher', () => ({
  useGoLauncher: () => ({ items: [] }),
}));
vi.mock('../SortablePinnedApps', () => ({ SortablePinnedApps: () => null }));

import { lightTheme } from '../../../styles/theme-light';
import { describeNameSearch } from '../../Mobile/appsSearch/nameSearchCases';
import { AppsHomeDesktop } from '../AppsHomeDesktop';

describeNameSearch('The search on the tablet’s Apps page', {
  renderBox: (store) => {
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <AppsHomeDesktop
            myAddress=""
            myApp={null}
            myName=""
            myWebsite={null}
            setMode={vi.fn()}
          />
        </ThemeProvider>
      </Provider>
    );
  },
});
