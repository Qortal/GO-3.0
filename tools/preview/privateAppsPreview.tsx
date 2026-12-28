/**
 * Dev-only preview of GO's window for private apps, with made-up names,
 * groups and apps and a pretend node: nothing leaves the page. Run
 * `npm run dev` and open /tools/preview/private-apps.html, with any of
 * ?theme=light, ?lang=de, ?list=empty|error|slow, ?groups=0, ?names=0,
 * ?admin=no|unknown, ?open=fail, ?publish=fail|slow and ?update=0 (or 1, 2;
 * starts on an update of that app). Not a build input, so it never ships.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Box, Button, CssBaseline } from '@mui/material';
import { getDefaultStore } from 'jotai';
import i18n from '../../src/i18n/i18n';
import '../../src/styles/index.css';
import { QORTAL_APP_CONTEXT } from '../../src/App';
import { ThemeProvider } from '../../src/components/Theme/ThemeContext';
import {
  groupsPropertiesAtom,
  memberGroupsAtom,
  memberGroupsLoadedAddressAtom,
  myGroupsWhereIAmAdminAtom,
  sortablePinnedAppsAtom,
} from '../../src/atoms/global';
import { AppsPrivate } from '../../src/components/Apps/AppsPrivate';
import { subscribeToEvent } from '../../src/utils/events';

const query = new URLSearchParams(location.search);
localStorage.setItem(
  'saved_ui_theme',
  JSON.stringify({ mode: query.get('theme') ?? 'dark' })
);
void i18n.changeLanguage(query.get('lang') ?? 'en');

const WALLET = 'QpreviewWallet';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A coloured square, for a logo. */
const logo = (color: string, letter: string): string => {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const context = canvas.getContext('2d')!;
  context.fillStyle = color;
  context.fillRect(0, 0, 96, 96);
  context.fillStyle = '#ffffff';
  context.font = 'bold 56px sans-serif';
  context.textAlign = 'center';
  context.fillText(letter, 48, 68);
  return canvas.toDataURL('image/png');
};

const LONG_NAME =
  'The team’s shared calendar, shift planner and holiday requests';
const LONG_GROUP = 'Volunteers of the northern region and their families';
const groups =
  query.get('groups') === '0'
    ? []
    : [
        { groupId: 42, groupName: 'Garden club', isOpen: false },
        { groupId: 77, groupName: LONG_GROUP, isOpen: false },
      ];
const apps = [
  { identifier: 'garden-planner', groupId: 42, appName: 'Garden planner' },
  {
    identifier: 'northern-region-calendar-and-shift-planner-2026',
    groupId: 77,
    appName: LONG_NAME,
  },
  { identifier: 'q-notes', groupId: 42, appName: '' },
];

const store = getDefaultStore();
store.set(memberGroupsAtom, groups as never);
store.set(myGroupsWhereIAmAdminAtom, groups as never);
store.set(
  groupsPropertiesAtom,
  Object.fromEntries(groups.map((group) => [group.groupId, group])) as never
);
store.set(memberGroupsLoadedAddressAtom, WALLET);
if (query.get('list') !== 'empty' && query.get('list') !== 'error') {
  store.set(
    sortablePinnedAppsAtom,
    apps
      .filter((app) => app.appName)
      .map((app, index) => ({
        isPrivate: true,
        isPreview: true,
        privateAppProperties: {
          ...app,
          name: 'alice',
          service: 'DOCUMENT',
          logo: logo(index ? '#8a5cf6' : '#2e9e5b', app.appName[0]),
        },
      })) as never
  );
}

(window as unknown as { appStorage?: unknown }).appStorage = {
  get: async () => undefined,
  set: async () => undefined,
  delete: async () => undefined,
};

const packed = btoa(
  JSON.stringify({
    app: btoa('zip'),
    logo: logo('#d9822b', 'N').split(',')[1],
    name: 'Notes',
  })
);
(window as unknown as { sendMessage: unknown }).sendMessage = async (
  action: string
) => {
  await wait(700);
  if (action === 'DECRYPT_QORTAL_GROUP_DATA') return packed;
  if (action === 'ENCRYPT_QORTAL_GROUP_DATA') return 'RU5D';
  if (action === 'publishOnQDN') {
    if (query.get('publish') === 'slow') await wait(60_000);
    return query.get('publish') === 'fail'
      ? { error: 'Not enough QORT for the fee: 0.01 QORT is needed' }
      : { signature: 'preview' };
  }
  return {};
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(
    input instanceof Request ? input.url : String(input),
    location.href
  );
  const path = url.pathname;
  if (path.startsWith('/names/address/')) {
    return json(
      query.get('names') === '0' ? [] : [{ name: 'alice' }, { name: 'bob' }]
    );
  }
  if (path === '/arbitrary/resources/search') {
    if (query.get('list') === 'slow') await wait(60_000);
    if (query.get('list') === 'error') return json({}, 500);
    return json(
      query.get('list') === 'empty'
        ? []
        : apps.map((app, index) => ({
            created: Date.UTC(2026, 10, 3 + index * 9),
            identifier: app.identifier,
            metadata: {
              description: `qortal-hub-private-app;groupId=${app.groupId}`,
            },
            name: 'alice',
            service: 'DOCUMENT',
          }))
    );
  }
  if (path.startsWith('/groups/members/')) {
    if (query.get('admin') === 'unknown') return json({}, 500);
    return json({
      members: [
        {
          isAdmin: true,
          member: query.get('admin') === 'no' ? 'Qother' : WALLET,
        },
      ],
    });
  }
  if (path === '/transactions/unitfee') return new Response('1000000');
  if (path.endsWith('/zip')) {
    const hash = 'P'.repeat(43);
    return new Response(`/render/hash/${hash}?secret=${hash}`);
  }
  if (path.startsWith('/arbitrary/DOCUMENT/')) {
    await wait(700);
    return query.get('open') === 'fail'
      ? json({ message: 'Data unavailable' }, 404)
      : new Response('RU5D');
  }
  if (url.origin === location.origin) return realFetch(input, init);
  return json({}, 404);
};

subscribeToEvent('addTab', (event: CustomEvent) => {
  console.log('[preview] open app', event.detail?.data?.label);
});

function Preview() {
  const [open, setOpen] = useState(true);
  return (
    <Box sx={{ bgcolor: 'background.default', height: '100dvh', p: 2 }}>
      <Button onClick={() => setOpen(true)} variant="outlined">
        Private apps
      </Button>
      <AppsPrivate
        myAddress={WALLET}
        myName="alice"
        onClose={() => setOpen(false)}
        open={open}
        updateRequest={
          query.has('update')
            ? {
                groupId: apps[Number(query.get('update')) || 0].groupId,
                identifier: apps[Number(query.get('update')) || 0].identifier,
                name: 'alice',
                service: 'DOCUMENT',
              }
            : null
        }
      />
    </Box>
  );
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <CssBaseline />
    <QORTAL_APP_CONTEXT.Provider value={{ show: () => wait(200) } as never}>
      <Preview />
    </QORTAL_APP_CONTEXT.Provider>
  </ThemeProvider>
);
