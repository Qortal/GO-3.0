import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Box, ButtonBase, Divider, Drawer, Typography } from '@mui/material';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import InsertLinkRoundedIcon from '@mui/icons-material/InsertLinkRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import MusicNoteRoundedIcon from '@mui/icons-material/MusicNoteRounded';
import OpenInBrowserRoundedIcon from '@mui/icons-material/OpenInBrowserRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import PersonSearchRoundedIcon from '@mui/icons-material/PersonSearchRounded';
import PhotoCameraRoundedIcon from '@mui/icons-material/PhotoCameraRounded';
import { useTranslation } from 'react-i18next';
import { Capacitor } from '@capacitor/core';
import { QappPress, type QappPressEvent } from '../../../plugins/QappPress';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';
import { SAFE_AREA_BOTTOM } from '../../../utils/mobileSafeArea';
import { hasNativeClipboardImages } from '../../../utils/nativeClipboardImage';
import { useGoLayout } from '../../../layout/goLayout';
import { buildQappPressFrameSource } from './qappPressFrame';
import {
  appFromFrameUrl,
  cleanLabel,
  lookUpFor,
  menuItemsFor,
  readPressReport,
  type QAppMenuAction,
  type QAppMenuEntry,
} from './qappMenuItems';
import { runQAppMenuAction, type QAppPressMenu } from './qappMenuActions';
import { appFrameAt, originOf } from './qappPressTarget';

const LABEL_KEYS: Record<Exclude<QAppMenuAction, 'lookUp'>, string> = {
  openLink: 'core:qapp_menu.open_link',
  openQortalLink: 'core:qapp_menu.open_qortal_link',
  openWebLink: 'core:qapp_menu.open_web_link',
  saveLinkedFile: 'core:qapp_menu.save_linked_file',
  copyLink: 'core:qapp_menu.copy_link',
  savePicture: 'core:qapp_menu.save_picture',
  copyPicture: 'core:qapp_menu.copy_picture',
  copyPictureLink: 'core:qapp_menu.copy_picture_link',
  saveVideo: 'core:qapp_menu.save_video',
  saveSound: 'core:qapp_menu.save_sound',
  saveSoundM4a: 'core:qapp_menu.save_sound_m4a',
  copyVideoFrame: 'core:qapp_menu.copy_video_frame',
  saveVideoFrame: 'core:qapp_menu.save_video_frame',
  copy: 'core:qapp_menu.copy',
};

const ICONS: Record<QAppMenuAction, ReactNode> = {
  lookUp: <PersonSearchRoundedIcon />,
  openLink: <OpenInNewRoundedIcon />,
  openQortalLink: <OpenInNewRoundedIcon />,
  openWebLink: <OpenInBrowserRoundedIcon />,
  saveLinkedFile: <DownloadRoundedIcon />,
  copyLink: <LinkRoundedIcon />,
  savePicture: <DownloadRoundedIcon />,
  copyPicture: <ContentCopyRoundedIcon />,
  copyPictureLink: <InsertLinkRoundedIcon />,
  saveVideo: <DownloadRoundedIcon />,
  saveSound: <DownloadRoundedIcon />,
  saveSoundM4a: <MusicNoteRoundedIcon />,
  copyVideoFrame: <ContentCopyRoundedIcon />,
  saveVideoFrame: <PhotoCameraRoundedIcon />,
  copy: <ContentCopyRoundedIcon />,
};

/** Native forgets a menu after 2 minutes; the sheet closes a moment before. */
export const MENU_OPEN_MS = 2 * 60_000 - 5_000;

type OpenMenu = QAppPressMenu & { groups: QAppMenuEntry[][] };

/** The frame script is installed once a run. */
let installed: Promise<boolean> | null = null;

const installFrameScript = (): Promise<boolean> => {
  if (!installed) {
    installed = QappPress.install(
      buildQappPressFrameSource(window.location.origin)
    )
      .then(({ installed: done }) => done === true)
      .catch((error) => {
        console.warn('[QAppLongPressMenu] frame script not installed', error);
        installed = null;
        return false;
      });
  }
  return installed;
};

/** For tests: the next mount installs again. */
export const resetQAppLongPressInstall = () => {
  installed = null;
};

/** A link shown as the sheet's title: on one line, cut when long. */
const shortLink = (link: string) => {
  const clean = cleanLabel(link, 4_096);
  return clean.length > 80 ? `${clean.slice(0, 79)}…` : clean;
};

/**
 * The menu a long press opens inside a Q-App or website on GO's phones:
 * look up a name or address, open or copy a link, save or copy a picture,
 * save a video or a sound, copy the word the press selected. Native passes
 * a press on only while a real finger holds there (QappPressPlugin.java);
 * here it is checked against the app frame shown under the finger.
 */
export const QAppLongPressMenu = ({ enabled }: { enabled: boolean }) => {
  const { t } = useTranslation(['core']);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  // GO tablets and landscape: a centred sheet, not rows across the screen.
  const centredSheet = useGoLayout((l) => l.go && l.widthClass !== 'compact');

  const close = useCallback(() => setMenu(null), []);

  useEffect(() => {
    if (
      !Capacitor.isNativePlatform() ||
      Capacitor.getPlatform() !== 'android'
    ) {
      return undefined;
    }
    let stopped = false;
    let remove: (() => Promise<void>) | null = null;
    const onPress = (event: QappPressEvent) => {
      if (!enabledRef.current || !event?.menuId) return;
      let raw: unknown;
      try {
        raw = JSON.parse(String(event.report));
      } catch {
        return;
      }
      const report = readPressReport(raw);
      if (!report) return;
      // The app frame shown under the finger, from the frame that reported.
      const frame = appFrameAt(event.x, event.y);
      const app = frame ? appFromFrameUrl(frame.src || '') : null;
      if (!app || originOf(event.origin) !== app.nodeOrigin) return;
      const groups = menuItemsFor(report, app, {
        copyPictures: hasNativeClipboardImages(),
        soundM4a: true,
      });
      if (!groups.length) return;
      setMenu({ menuId: event.menuId, report, app, groups });
    };
    void installFrameScript();
    void QappPress.addListener('press', onPress).then((handle) => {
      if (stopped) void handle.remove();
      else remove = handle.remove;
    });
    return () => {
      stopped = true;
      void remove?.();
    };
  }, []);

  useEffect(() => {
    if (!enabled) setMenu(null);
  }, [enabled]);

  useEffect(() => {
    if (!menu) return undefined;
    const timer = window.setTimeout(close, MENU_OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [menu, close]);

  // Drawn over the app, so Back closes it before anything the app or its
  // window put on Back (an app's full screen, Q-Manager over a chat).
  useAndroidBack(
    () => {
      close();
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: !!menu }
  );
  useCloseWithGoWindows(!!menu, close);

  const choose = (entry: QAppMenuEntry) => {
    if (!menu || entry.disabled) return;
    const chosen = menu;
    close();
    void runQAppMenuAction(entry.action, chosen);
  };

  const label = (entry: QAppMenuEntry) =>
    entry.action === 'lookUp'
      ? t('core:qapp_menu.see_in_explorer', {
          text: entry.label ?? '',
          postProcess: 'capitalizeFirstChar',
        })
      : t(LABEL_KEYS[entry.action], { postProcess: 'capitalizeFirstChar' });

  const name = menu ? lookUpFor(menu.report) : null;
  const title = menu
    ? cleanLabel(name ?? '') ||
      (menu.report.link ? shortLink(menu.report.link) : '') ||
      menu.app.appName
    : '';
  const subtitle = menu && title !== menu.app.appName ? menu.app.appName : '';

  return (
    <Drawer
      anchor="bottom"
      open={!!menu}
      onClose={close}
      sx={{ zIndex: 2600 }}
      PaperProps={{
        'aria-label': t('core:qapp_menu.label', {
          postProcess: 'capitalizeFirstChar',
        }),
        sx: {
          backgroundColor: 'background.paper',
          backgroundImage: 'none',
          borderTop: 1,
          borderColor: 'divider',
          borderTopLeftRadius: 20,
          borderTopRightRadius: 20,
          color: 'text.primary',
          maxHeight: '80dvh',
          overflowY: 'auto',
          paddingBottom: `calc(${SAFE_AREA_BOTTOM} + 12px)`,
          ...(centredSheet ? { maxWidth: 560, mx: 'auto' } : {}),
        },
      }}
    >
      {menu ? (
        <Box sx={{ px: 2, pt: 1 }}>
          <Box
            sx={{
              backgroundColor: 'action.disabled',
              borderRadius: 999,
              height: 4,
              mb: 1.5,
              mx: 'auto',
              width: 36,
            }}
          />
          {title ? (
            <Box sx={{ mb: 1, minWidth: 0, px: 1.25 }}>
              <Typography
                noWrap
                dir="auto"
                sx={{ fontSize: '0.95rem', fontWeight: 700 }}
              >
                {title}
              </Typography>
              {subtitle ? (
                <Typography
                  noWrap
                  dir="auto"
                  sx={{ color: 'text.secondary', fontSize: '0.78rem' }}
                >
                  {subtitle}
                </Typography>
              ) : null}
            </Box>
          ) : null}
          {menu.groups.map((group, index) => (
            <Fragment key={group.map((entry) => entry.action).join('-')}>
              {index > 0 ? <Divider sx={{ my: 0.5 }} /> : null}
              {group.map((entry) => (
                <ButtonBase
                  key={entry.action}
                  disabled={entry.disabled}
                  onClick={() => choose(entry)}
                  sx={{
                    alignItems: 'center',
                    borderRadius: '14px',
                    display: 'flex',
                    gap: 1.5,
                    justifyContent: 'flex-start',
                    minHeight: 52,
                    opacity: entry.disabled ? 0.55 : 1,
                    px: 1.25,
                    textAlign: 'start',
                    width: '100%',
                    '&:active': { backgroundColor: 'action.hover' },
                  }}
                >
                  <Box
                    sx={{
                      alignItems: 'center',
                      color: 'text.secondary',
                      display: 'flex',
                      flexShrink: 0,
                      justifyContent: 'center',
                      width: 28,
                    }}
                  >
                    {ICONS[entry.action]}
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography
                      dir="auto"
                      sx={{
                        fontSize: '0.98rem',
                        fontWeight: 600,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {label(entry)}
                    </Typography>
                    {entry.hint === 'm4a' ? (
                      <Typography
                        sx={{ color: 'text.secondary', fontSize: '0.78rem' }}
                      >
                        {t('core:qapp_menu.save_sound_m4a_hint')}
                      </Typography>
                    ) : null}
                    {entry.reason === 'streamed' ? (
                      <Typography
                        sx={{ color: 'text.secondary', fontSize: '0.78rem' }}
                      >
                        {t('core:qapp_menu.streamed', {
                          postProcess: 'capitalizeFirstChar',
                        })}
                      </Typography>
                    ) : null}
                  </Box>
                </ButtonBase>
              ))}
            </Fragment>
          ))}
        </Box>
      ) : null}
    </Drawer>
  );
};
