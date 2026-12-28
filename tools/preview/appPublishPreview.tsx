/**
 * Dev-only preview of publishing on a phone: My apps, the publish form for a
 * new Q-App or website and for an update, and an app's page with its
 * publisher's buttons, against a made-up node. Nothing is published: the
 * publish answers after a moment, and an opened app only logs.
 * Run `npm run dev` and open /tools/preview/app-publish.html
 * (?names=0 for an account without a name; ?names=fail for no answer;
 * ?none=1 for one with nothing published; ?slow=1 for names that never load;
 * ?failpage=1 for a page part that fails after its app).
 * Not a build input, so it never ships.
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Box, Button, CssBaseline, Stack } from '@mui/material';
import { getDefaultStore, useAtom, useAtomValue, useSetAtom } from 'jotai';
import '../../src/i18n/i18n';
import '../../src/styles/index.css';
import {
  ThemeProvider,
  useThemeContext,
} from '../../src/components/Theme/ThemeContext';
import {
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
  userInfoAtom,
} from '../../src/atoms/global';
import { QORTAL_APP_CONTEXT } from '../../src/App';
import { AppsLibraryDesktop } from '../../src/components/Apps/AppsLibraryDesktop';
import { AppPage } from '../../src/components/Apps/AppPage/AppPage';
import { PublishFormHost } from '../../src/components/Apps/PublishFormHost';
import { PaymentPublishDialog } from '../../src/components/App/PaymentPublishDialog';
import { appsTopBarSlotAtom } from '../../src/components/Mobile/appsTopBar/appsTopBarState';
import { subscribeToEvent } from '../../src/utils/events';

const WALLET = 'QpreviewWallet';
const LONG_NAME = 'A name that somebody made as long as forty';
const store = getDefaultStore();
const query = new URLSearchParams(location.search);
store.set(userInfoAtom, { address: WALLET, name: 'Q-Notes' } as never);
(window as unknown as { androidBridge?: unknown }).androidBridge = {
  postMessage: () => undefined,
};

const names = query.get('names') === '0' ? [] : ['Q-Notes', LONG_NAME, 'crow'];
const day = 86_400_000;
const details = (title: string, description: string, category = 'TOOLS') => ({
  title,
  description,
  category,
  tags: ['notes', 'private', 'markdown'],
});
const published = [
  {
    name: 'Q-Notes',
    service: 'APP',
    created: Date.now() - 200 * day,
    updated: Date.now() - 12 * day,
    size: 2_400_000,
    metadata: details(
      'Q-Notes',
      'Notes that only you can read, on every device you use Qortal on.'
    ),
  },
  {
    name: LONG_NAME,
    service: 'APP',
    created: Date.now() - 90 * day,
    updated: Date.now() - 2 * day,
    size: 9_100_000,
    metadata: details(
      'An app with a title that takes all of the room there is on a phone',
      'A description that is as long as the network allows, to see what the cards and the preview do with it when somebody has a lot to say about an app and says all of it, up to the very last letter that still fits in here.',
      'GAMES'
    ),
  },
  {
    name: 'crow',
    service: 'WEBSITE',
    created: Date.now() - 400 * day,
    updated: Date.now() - 30 * day,
    size: 700_000,
    metadata: details('Crow’s nest', 'A website.', 'NEWS'),
  },
];
const mine = query.has('none') ? [] : published;
const others = Array.from({ length: 8 }, (_, index) => ({
  name: `App number ${index}`,
  service: 'APP',
  created: Date.now() - index * day,
  metadata: details(`App number ${index}`, 'What it does.'),
}));

/** A phone's tall screenshot, drawn here. */
const picture = async (color: string) => {
  const canvas = document.createElement('canvas');
  canvas.width = 540;
  canvas.height = 1170;
  const context = canvas.getContext('2d')!;
  const shade = context.createLinearGradient(0, 0, 540, 1170);
  shade.addColorStop(0, color);
  shade.addColorStop(1, '#10131a');
  context.fillStyle = shade;
  context.fillRect(0, 0, 540, 1170);
  context.fillStyle = 'rgba(255, 255, 255, 0.85)';
  for (let row = 0; row < 7; row += 1) {
    context.fillRect(40, 140 + row * 130, 300 + ((row * 97) % 160), 34);
  }
  return new Promise<Blob>((resolve) =>
    canvas.toBlob((blob) => resolve(blob!), 'image/png')
  );
};

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes('/names/address/')) {
    if (query.get('names') === 'fail') return new Response('', { status: 502 });
    if (query.has('slow')) return new Promise<Response>(() => undefined);
    return json(names.map((name) => ({ name, owner: WALLET })));
  }
  if (url.includes('/transactions/unitfee')) return json(1_000_000);
  if (url.includes('identifier=qhub_app_')) {
    const name = new URL(url).searchParams.get('name');
    if (name !== 'Q-Notes') return json([]);
    return json([
      {
        name,
        service: 'JSON',
        identifier: 'qhub_app_page_v1_APP',
        latestSignature: 'P',
      },
      {
        name,
        service: 'IMAGE',
        identifier: 'qhub_app_shots_v1_APP',
        latestSignature: 'S',
      },
    ]);
  }
  if (url.includes('/resource/status/')) return json({ status: 'READY' });
  if (url.includes('/arbitrary/JSON/')) {
    return json({
      v: 1,
      about: 'Write a note, and it is encrypted before it leaves your phone.',
      whatsNew: 'Folders.',
      version: '1.4.2',
      links: { website: 'https://q-notes.example' },
      updated: 1,
    });
  }
  if (url.includes('filepath=shots.json')) {
    return json({
      v: 1,
      shots: [
        { file: '1.webp', caption: 'All notes' },
        { file: '2.webp', caption: 'Writing' },
      ],
      updated: 1,
    });
  }
  if (url.includes('/arbitrary/IMAGE/')) {
    return new Response(
      await picture(url.includes('1.webp') ? '#3f7bd9' : '#7a4fd0')
    );
  }
  if (url.includes('/arbitrary/resources/search')) {
    const wanted = new URL(url).searchParams;
    return json(
      mine.filter(
        (app) =>
          app.name === wanted.get('name') &&
          app.service === wanted.get('service')
      )
    );
  }
  if (/\/(arbitrary|names|polls|addresses|admin|groups)\//.test(url)) {
    return json([], 404);
  }
  return realFetch(input as RequestInfo, init);
};
// The screenshots are shown by address: the service worker isn't here.
const realSrc = Object.getOwnPropertyDescriptor(
  HTMLImageElement.prototype,
  'src'
)!;
Object.defineProperty(HTMLImageElement.prototype, 'src', {
  ...realSrc,
  set(this: HTMLImageElement, value: string) {
    if (!/\/arbitrary\/IMAGE\//.test(value)) {
      realSrc.set!.call(this, value);
      return;
    }
    void picture(value.includes('1.webp') ? '#3f7bd9' : '#7a4fd0').then(
      (blob) => realSrc.set!.call(this, URL.createObjectURL(blob))
    );
  },
});

window.sendMessage = (async (action: string, payload: any) => {
  console.log('[preview] publish', action, payload?.service, payload);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  if (query.has('failpage') && payload?.service === 'JSON') {
    return { error: 'Insufficient balance' };
  }
  return { signature: 'previewSignature' };
}) as never;

const categories = [
  { id: 'GAMES', name: 'Games' },
  { id: 'NEWS', name: 'News' },
  { id: 'TOOLS', name: 'Tools' },
];

/** For the pictures: a zip or a screenshot "picked" on the phone. */
const pickInto = (selector: string, files: File[]) => {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};
Object.assign(window, {
  pickZip: (name = 'q-notes-1.5.0.zip', megabytes = 2.3) =>
    pickInto('input[type=file][accept*=".zip"]', [
      new File(
        [
          new Uint8Array([0x50, 0x4b, 3, 4]),
          new Uint8Array(Math.round(megabytes * 1024 * 1024)),
        ],
        name
      ),
    ]),
  pickShots: async (...colors: string[]) =>
    pickInto(
      'input[type=file][accept*="image/png"]',
      await Promise.all(
        colors.map(
          async (color, index) =>
            new File([await picture(color)], `shot-${index}.png`, {
              type: 'image/png',
            })
        )
      )
    ),
  typeIn: (label: string, text: string) => {
    const field = [
      ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        'input, textarea'
      ),
    ].find(
      (element) =>
        element.getAttribute('aria-label') === label ||
        element.labels?.[0]?.textContent === label
    );
    if (!field) return `no ${label}`;
    const prototype = Object.getPrototypeOf(field);
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  },
});

function Snack() {
  const [open, setOpen] = useAtom(openSnackGlobalAtom);
  const info = useAtomValue(infoSnackGlobalAtom) as { message?: string } | null;
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => setOpen(false), 2500);
    return () => clearTimeout(timer);
  }, [info, open, setOpen]);
  return open && info ? (
    <Box
      sx={{
        bgcolor: 'background.paper',
        borderRadius: 3,
        boxShadow: 6,
        left: 12,
        p: 1.5,
        position: 'fixed',
        right: 12,
        top: 60,
        zIndex: 2000,
      }}
    >
      {info.message}
    </Box>
  ) : null;
}

function Preview() {
  const { toggleTheme } = useThemeContext();
  const setSlot = useSetAtom(appsTopBarSlotAtom);
  const setInfo = useSetAtom(infoSnackGlobalAtom);
  const setOpen = useSetAtom(openSnackGlobalAtom);
  const [mode, setMode] = useState(query.get('mode') ?? 'library');
  const [openedApp, setOpenedApp] = useState<any>(mine[0] ?? null);
  const [question, setQuestion] = useState<{
    message: any;
    answer: (yes: boolean) => void;
  } | null>(null);
  const [context] = useState(() => ({
    show: (message: unknown) =>
      new Promise((resolve, reject) =>
        setQuestion({
          message,
          answer: (yes) => {
            setQuestion(null);
            if (yes) resolve(undefined);
            else reject({ isCanceled: true });
          },
        })
      ),
  }));
  useState(() => {
    subscribeToEvent('navigateBack', () => setMode('library'));
    subscribeToEvent('selectedAppInfo', (event: CustomEvent) => {
      setOpenedApp(event.detail?.data);
      setMode('appInfo');
    });
    subscribeToEvent('addTab', (event: CustomEvent) => {
      console.log('[preview] open app', event.detail?.data?.name);
    });
    subscribeToEvent('openGlobalSnackBar', (event: CustomEvent) => {
      setInfo(event.detail as never);
      setOpen(true);
    });
    subscribeToEvent('closeGlobalSnackBar', () => setOpen(false));
  });
  return (
    <QORTAL_APP_CONTEXT.Provider value={context as never}>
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
          <Button onClick={toggleTheme} size="small" variant="outlined">
            theme
          </Button>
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
        </Stack>
        <Box sx={{ flex: 1, minHeight: 0 }}>
          <AppsLibraryDesktop
            availableQapps={[...mine, ...others]}
            categories={categories}
            contentHeight="100%"
            externalSearchRequest={null}
            getQapps={() => undefined}
            isMobile
            isShow={mode === 'library'}
            myAddress={WALLET}
            myName={names[0] ?? ''}
            setMode={setMode}
          />
          <PublishFormHost
            categories={categories}
            contentHeight="100%"
            isLive
            isMobile
            isOnScreen
            mode={mode}
            myAddress={WALLET}
            myName={names[0] ?? ''}
            setMode={setMode}
          />
          {mode === 'appInfo' && openedApp && (
            <Box sx={{ height: '100%', overflow: 'auto' }}>
              <AppPage app={openedApp} myName={names[0] ?? ''} />
            </Box>
          )}
        </Box>
        <Snack />
        <PaymentPublishDialog
          message={question?.message ?? { message: '' }}
          onAccept={() => question?.answer(true)}
          onCancel={() => question?.answer(false)}
          open={!!question}
        />
      </Box>
    </QORTAL_APP_CONTEXT.Provider>
  );
}

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <CssBaseline />
    <Preview />
  </ThemeProvider>
);
