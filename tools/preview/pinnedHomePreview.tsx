/**
 * Dev-only preview of the phone's Apps window (the open tabs, and under them
 * the desktop Hub's launcher laid out like a phone: pinned apps, bookmarks,
 * folders, the open folder animation; the official and community apps; the
 * small buttons in the top bar and the search bar at the bottom), with
 * made-up apps, folders, bookmarks and open tabs. Opening an app only logs.
 * Run `npm run dev` and open /tools/preview/pinned-home.html
 * (add ?devmode=1 for the Dev Mode button:
 * the page then passes for the Android app, without its native side, so a
 * picked zip ends in the build error; ?saved=1 for an account whose layout
 * is on QDN, but not as it is here; ?tabs=0 for no open tabs; ?app=1 to start
 * on an app, with its address in the top bar: tap that for its link window).
 * Not a build input, so it never ships.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Box, Button, CssBaseline, Stack } from '@mui/material';
import { getDefaultStore, useSetAtom } from 'jotai';
import '../../src/i18n/i18n';
import '../../src/styles/index.css';
import {
  ThemeProvider,
  useThemeContext,
} from '../../src/components/Theme/ThemeContext';
import {
  isUsingImportExportSettingsAtom,
  settingsQDNLastUpdatedAtom,
  userInfoAtom,
} from '../../src/atoms/global';
import { savedAppsStateAtom } from '../../src/components/Apps/AppsLauncher/savedAppsSync';
import { mobileTabOrganizationStateAtom } from '../../src/components/Mobile/mobileTabOrganizationStore';
import {
  emptyOrganization,
  type MobileTabOrganization,
} from '../../src/components/Mobile/mobileTabOrganization';
import { AppsLibraryDesktop } from '../../src/components/Apps/AppsLibraryDesktop';
import { MobileTopBarSearch } from '../../src/components/Mobile/MobileTopBarSearch';
import { appsTopBarSlotAtom } from '../../src/components/Mobile/appsTopBar/appsTopBarState';
import { executeEvent, subscribeToEvent } from '../../src/utils/events';
import { goDevModeEnabledAtom } from '../../src/components/Mobile/devMode/devModeApp';

const WALLET = 'QpreviewWallet';
const store = getDefaultStore();
const query = new URLSearchParams(location.search);
if (query.has('devmode')) {
  (window as unknown as { androidBridge?: unknown }).androidBridge = {
    postMessage: () => undefined,
  };
  store.set(goDevModeEnabledAtom, true);
}
store.set(userInfoAtom, { address: WALLET, name: 'preview' } as never);

// What the desktop Hub saved for this account and the phone took in: a
// bookmark of a page in the row and a bookmark folder. GO's own folders
// below are moved in next to them on first start, as on a phone.
const hubBookmarks = {
  [WALLET]: {
    folders: [{ id: 'hub-media', name: 'Media', createdAt: 1, updatedAt: 1 }],
    bookmarks: [
      {
        id: 'hub-b1',
        name: 'Q-Tube',
        service: 'APP',
        appName: 'Q-Tube',
        path: '',
        link: 'qortal://APP/Q-Tube',
        folderId: 'hub-media',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'hub-b2',
        name: 'Playlists',
        service: 'APP',
        appName: 'Q-Tube',
        path: 'playlists',
        link: 'qortal://APP/Q-Tube/playlists',
        folderId: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    updatedAt: 1,
  },
};
// The account's settings on QDN were read and hold no launcher yet: a change
// brings up the window that offers to save it there (saving only logs here).
store.set(isUsingImportExportSettingsAtom, false as never);
store.set(settingsQDNLastUpdatedAtom, 0 as never);
store.set(savedAppsStateAtom, {
  address: WALLET,
  status: 'read',
  saved: { pins: [], data: { folders: [], bookmarks: [] }, order: [] },
  hasCopy: query.has('saved'),
});
const previewStorage = new Map<string, unknown>([
  ['qortal_app_bookmarks_by_address', hubBookmarks],
]);
(window as unknown as { appStorage?: unknown }).appStorage = {
  get: async (key: string) => structuredClone(previewStorage.get(key)),
  set: async (key: string, value: unknown) => {
    previewStorage.set(key, structuredClone(value));
  },
  delete: async (key: string) => {
    previewStorage.delete(key);
  },
};

const apps = (names: string[]) =>
  names.map((name) => ({ key: `APP|${name}`, name }));

const folderSpec: {
  id: string;
  name: string;
  size?: 'small';
  apps: string[];
}[] = [
  {
    id: 'f-ai',
    name: 'AI',
    size: 'small',
    apps: ['Qortino', 'Q-Assist', 'Brain', 'Chip'],
  },
  {
    id: 'f-money',
    name: 'Money',
    size: 'small',
    apps: [
      'Q-Wallets',
      'Q-Trade',
      'Q-Fund',
      'Q-Bank',
      'Q-Pay',
      'Q-Coin',
      'Q-Shop',
      'Q-Mint',
      'Q-Stats',
    ],
  },
  {
    id: 'f-tools',
    name: 'Tools',
    apps: [
      'Q-Files',
      'Q-Notes',
      'Q-Store',
      'Q-Droid',
      'Q-Play',
      'Q-Folder',
      'Q-VPN',
      'Q-Calc',
      'Q-Music',
      'Q-Keys',
      'Q-Compass',
    ],
  },
  {
    id: 'f-travel',
    name: 'Travel',
    apps: [
      'Q-Map',
      'Q-Pin',
      'Q-Ride',
      'Q-Route',
      'Q-Train',
      'Q-Grab',
      'Q-Bolt',
      'Q-Fly',
      'Q-Sale',
      'Q-Air',
      'Q-Kiwi',
    ],
  },
  {
    id: 'f-social',
    name: 'Social',
    apps: ['Q-Mail', 'Q-Tube', 'Q-Chat', 'Q-Blog', 'Quitter', 'Q-Video'],
  },
  {
    id: 'f-utility',
    name: 'Utility',
    apps: ['Q-Brave', 'Q-Spark', 'Qortal Hub', 'Q-Mush', 'Q-Up'],
  },
  {
    id: 'f-devices',
    name: 'Devices',
    size: 'small',
    apps: [
      'Q-Router',
      'Q-Home',
      'Q-Node',
      'Q-Cloud',
      'Q-Term',
      'Q-Pad',
      'Q-Shell',
    ],
  },
];

const organization: MobileTabOrganization = {
  ...emptyOrganization(),
  folders: folderSpec.map((spec, index) => ({
    id: spec.id,
    name: spec.name,
    tabKeys: apps(spec.apps).map((app) => app.key),
    order: index,
    row: 0,
    size: spec.size,
  })),
  tabFolderMap: Object.fromEntries(
    folderSpec.flatMap((spec) =>
      apps(spec.apps).map((app) => [app.key, spec.id])
    )
  ),
  savedTabs: Object.fromEntries(
    folderSpec.flatMap((spec) =>
      apps(spec.apps).map((app) => [
        app.key,
        { service: 'APP', name: app.name, label: app.name },
      ])
    )
  ),
};
store.set(mobileTabOrganizationStateAtom, {
  walletAddress: WALLET,
  organization,
  ready: true,
});

let openTabs =
  query.get('tabs') === '0'
    ? []
    : [
        { tabId: 't1', service: 'APP', name: 'Q-Tube', label: 'Q-Tube' },
        { tabId: 't2', service: 'WEBSITE', name: 'Torq', label: 'Torq' },
        { tabId: 't3', service: 'APP', name: 'Q-Mail', label: 'Q-Mail' },
        { tabId: 't4', service: 'APP', name: 'Q-Wallets', label: 'Q-Wallets' },
        { tabId: 't5', service: 'APP', name: 'Quitter', label: 'Quitter' },
        {
          tabId: 't6',
          service: 'APP',
          name: 'Q-Tube',
          label: 'Q-Tube',
          path: '/video/qortal-intro',
        },
        {
          tabId: 't7',
          service: 'APP',
          name: 'Q-Tube',
          label: 'Q-Tube',
          path: '/channel/crowetic',
        },
      ];
let selected = openTabs[1];

const categories = [
  { id: 'ART', name: 'Art and Design' },
  { id: 'BLOCKCHAIN', name: 'Cryptocurrency and Blockchain' },
  { id: 'EDUCATION', name: 'Education' },
  { id: 'ENTERTAINMENT', name: 'Entertainment' },
  { id: 'FINANCE', name: 'Finance' },
  { id: 'GAMES', name: 'Games' },
  { id: 'MUSIC', name: 'Music' },
  { id: 'NEWS', name: 'News' },
  { id: 'OTHER', name: 'Uncategorized' },
];
const publishedApps = Array.from({ length: 60 }, (_, index) => ({
  name: index % 7 === 0 ? `Q-Something${index}` : `App number ${index}`,
  service: index % 5 === 0 ? 'WEBSITE' : 'APP',
  created: 1_700_000_000_000 + index * 86_400_000,
  metadata: {
    title: `App number ${index}`,
    description: 'What it does, in a line that may well be too long to fit.',
    category: categories[index % (categories.length - 2)].id,
  },
}));
const broadcast = () =>
  executeEvent('setTabsToNav', {
    data: { tabs: openTabs, selectedTab: selected },
  });

subscribeToEvent('removeTab', (event: CustomEvent) => {
  openTabs = openTabs.filter((tab) => tab.tabId !== event.detail?.data?.tabId);
  broadcast();
});
subscribeToEvent('closeAllTabs', () => {
  openTabs = [];
  broadcast();
});
subscribeToEvent('closeTabs', (event: CustomEvent) => {
  const closing: string[] = event.detail?.data?.tabIds ?? [];
  openTabs = openTabs.filter((tab) => !closing.includes(tab.tabId));
  broadcast();
});
subscribeToEvent('setSelectedTab', (event: CustomEvent) => {
  selected = event.detail?.data;
  console.log('[preview] select tab', selected?.name);
  broadcast();
});
subscribeToEvent('addTab', (event: CustomEvent) => {
  console.log('[preview] open app', event.detail?.data?.name);
});

function Preview() {
  const { toggleTheme } = useThemeContext();
  const setSlot = useSetAtom(appsTopBarSlotAtom);
  const [onApp, setOnApp] = useState(query.has('app'));
  const [addressOpen, setAddressOpen] = useState(false);
  useEffect(() => {
    subscribeToEvent('newTabWindow', () => setOnApp(false));
    subscribeToEvent('openGlobalSnackBar', (event: CustomEvent) =>
      console.log('[preview] says', event.detail?.message)
    );
  }, []);
  useEffect(() => {
    const timer = setTimeout(broadcast, 50);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Box
      sx={{
        bgcolor: 'background.default',
        display: 'flex',
        flexDirection: 'column',
        height: '100dvh',
        position: 'relative',
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', flexShrink: 0, height: 52, px: 1.25 }}
      >
        <Button size="small" variant="outlined" onClick={toggleTheme}>
          theme
        </Button>
        {onApp ? (
          <MobileTopBarSearch
            activeTab={openTabs[0]}
            activeTabId="t1"
            activeTabTitle="Q-Tube"
            activeTabUrl="qortal://APP/Q-Tube/channel/crowetic"
            expanded={addressOpen}
            onExpandedChange={setAddressOpen}
            showActiveTabUrl={!addressOpen}
          />
        ) : null}
        <Box
          ref={setSlot}
          sx={{
            alignItems: 'center',
            display: 'flex',
            flex: '1 1 0',
            justifyContent: 'space-evenly',
            minWidth: 0,
          }}
        />
        <Box
          sx={{
            bgcolor: 'action.selected',
            borderRadius: '50%',
            flexShrink: 0,
            height: 36,
            width: 36,
          }}
        />
      </Stack>
      {onApp ? (
        <Box sx={{ color: 'text.secondary', p: 3 }}>The app's page</Box>
      ) : null}
      <Box sx={{ display: onApp ? 'none' : 'block', flex: 1, minHeight: 0 }}>
        <AppsLibraryDesktop
          availableQapps={publishedApps}
          categories={categories}
          contentHeight="100%"
          externalSearchRequest={null}
          getQapps={() => undefined}
          isMobile
          isShow={!onApp}
          myAddress={WALLET}
          myName="preview"
          setMode={(mode: string) => console.log('[preview] page', mode)}
        />
      </Box>
    </Box>
  );
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <CssBaseline />
    <Preview />
  </ThemeProvider>
);
