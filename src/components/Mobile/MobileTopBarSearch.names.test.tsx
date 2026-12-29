import { useState } from 'react';
import { render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { Provider } from 'jotai';
import { vi } from 'vitest';

vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
}));
// src/test/setup.ts stubs asmcrypto out; addresses need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('./goLauncher/useGoLauncher', () => ({
  useGoLauncher: () => ({ items: [] }),
}));

import { lightTheme } from '../../styles/theme-light';
import { describeNameSearch } from './appsSearch/nameSearchCases';
import { MobileTopBarSearch } from './MobileTopBarSearch';

const Bar = () => {
  const [expanded, setExpanded] = useState(true);
  return (
    <MobileTopBarSearch
      activeTabUrl=""
      expanded={expanded}
      onExpandedChange={setExpanded}
    />
  );
};

describeNameSearch('The search in the top bar', {
  renderBox: (store) => {
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <Bar />
        </ThemeProvider>
      </Provider>
    );
  },
});
