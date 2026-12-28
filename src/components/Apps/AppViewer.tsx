import {
  forwardRef,
  type MutableRefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Box } from '@mui/material';
import { getBaseApiReact } from '../../App';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { useFrame } from 'react-frame-component';
import { useReloadOnNodeChange } from '../../hooks/useNodeUrl';
import { useQortalMessageListener } from '../../hooks/useQortalMessageListener';
import {
  forgetTabPublishes,
  subscribePublishWindow,
  tabPublishState,
} from '../../qdn/publish/publishJobs';
import { useThemeContext } from '../Theme/ThemeContext';
import { useTranslation } from 'react-i18next';
import { QORTAL_PROTOCOL } from '../../constants/constants';
import { appHeighOffsetPx } from '../Desktop/CustomTitleBar';
import { buildQappRenderUrl, isSafeQappPath } from '../../utils/qappPath';
import { buildPreviewUrl } from './appPreviewUrl';
import { withHubQuery } from './appRenderUrl';
import { useSetAtom } from 'jotai';
import { infoSnackGlobalAtom, openSnackGlobalAtom } from '../../atoms/global';
import { useQappPublishWindowBridge } from './useQappPublishWindowBridge';
import { isPrivateAppTab } from '../Mobile/privateAppTabIdentity';
import { listenOnFrameWindow } from '../../utils/frameWindowListener';

const identifierParam = (identifier: unknown): string =>
  identifier != null && identifier != 'null'
    ? encodeURIComponent(String(identifier))
    : '';

/**
 * The address a tab shows: a private app's preview, a Dev Mode app's own
 * address, or the node's /render/<service>/<name> address with GO's theme,
 * lang and identifier. Built only here, for the frame's first render (so it
 * starts loading with it) and for the effects that set it again on a change,
 * so the two always agree and the frame is not sent to a second address.
 * Null when there is none: a preview without an address yet, or a name or
 * path the node address refuses (the effect then shows the error).
 */
const tabAddress = (
  app: any,
  isDevMode: boolean,
  theme: string,
  lang: string
): string | null => {
  if (app?.isPreview) {
    return app?.url
      ? buildPreviewUrl(app.url, { language: lang, theme })
      : null;
  }
  if (isDevMode) return app?.url + `?theme=${theme}&lang=${lang}`;
  // GO's parameters (`hubQuery`) go after the page's own query and before
  // its fragment, so `page#top`, `/#/search?q=a` and `search?q=a` keep their
  // route and query and the app still gets theme, lang and identifier.
  return buildQappRenderUrl({
    baseUrl: getBaseApiReact(),
    service: app?.service,
    name: app?.name,
    rest: app?.path != null ? `/${app?.path}` : '',
    hubQuery: `theme=${theme}&lang=${lang}&identifier=${identifierParam(app?.identifier)}`,
  });
};

type AppViewerProps = {
  app: any;
  hide: boolean;
  isDevMode: boolean;
  /** False while another section, Home or Chat, is in front of it. */
  onScreen?: boolean;
};

export const AppViewer = forwardRef<HTMLIFrameElement, AppViewerProps>(
  ({ app, hide, isDevMode, onScreen = true }, iframeRef) => {
    const { window: frameWindow } = useFrame();
    const { path, history, changeCurrentIndex, resetHistory } =
      useQortalMessageListener(
        frameWindow,
        iframeRef,
        app?.tabId,
        isDevMode,
        isDevMode ? 'devapp' : app?.name,
        app?.service,
        app?.identifier,
        undefined,
        {
          isPrivate: isPrivateAppTab(app),
          isPreview: !!app?.isPreview,
        }
      );

    const { themeMode } = useThemeContext();
    const { i18n, t } = useTranslation(['auth', 'core', 'group', 'question']);
    const currentLang = i18n.language;
    const [url, setUrl] = useState(
      () => tabAddress(app, isDevMode, themeMode, currentLang) ?? ''
    );
    const setInfoSnackGlobal = useSetAtom(infoSnackGlobalAtom);
    const setOpenSnackGlobal = useSetAtom(openSnackGlobalAtom);

    // A refused node address: the tab loads nothing and says why.
    const showRefusedUrl = () => {
      console.warn('Refused a Q-App URL outside its own path', {
        name: app?.name,
        service: app?.service,
      });
      setInfoSnackGlobal({
        type: 'error',
        message: t('auth:message.error.invalid_qortal_link', {
          postProcess: 'capitalizeFirstChar',
        }),
      });
      setOpenSnackGlobal(true);
    };

    // GO-21: every node /render URL is built here or in tabAddress, with the
    // name and each path segment encoded. A name or path that would leave
    // /render/<SERVICE>/<name> gives null, and the tab does not load another
    // publisher's app. GO's parameters (`hubQuery`) go after the page's own
    // query and before its fragment (see tabAddress).
    const renderUrl = (rest: string, hubQuery: string): string | null => {
      const built = buildQappRenderUrl({
        baseUrl: getBaseApiReact(),
        service: app?.service,
        name: app?.name,
        rest,
        hubQuery,
      });
      if (built === null) showRefusedUrl();
      return built;
    };

    // A private app or a Dev Mode app is shown at its own address (app.url),
    // not at /render/<service>/<name>: that address would show another
    // resource (a private app's encrypted file), and a preview has no page
    // for a route it does not hold as a file. When such an app does not move
    // to a page itself, GO does not load one for it: the tab stays on the
    // page it shows.
    const showsOwnAddress = Boolean(app?.isPreview) || isDevMode;

    // A route that is only a fragment (a hash router's `/#/a`) needs no file:
    // such an app's own address with that fragment shows it. Null for any
    // other route.
    const ownAddressWithRoute = (route: unknown): string | null => {
      const rest = String(route ?? '').replace(/^\/+/, '');
      if (!rest.startsWith('#') || !app?.url) return null;
      const own = String(app.url);
      const fragmentAt = own.indexOf('#');
      return withHubQuery(
        `${fragmentAt === -1 ? own : own.slice(0, fragmentAt)}${rest}`,
        `theme=${themeMode}&lang=${currentLang}&time=${Date.now()}&isManualNavigation=false`
      );
    };

    // On mount the address is already set (tabAddress); this still runs
    // then, for a refused address's error, and sets it again on a change.
    useEffect(() => {
      if (app?.isPreview) return;
      const next = tabAddress(app, isDevMode, themeMode, currentLang);
      // Only a node address is refused (a Dev Mode one always builds).
      if (next === null) showRefusedUrl();
      const nextUrl = next ?? '';
      if (nextUrl !== url) setUrl(nextUrl);
    }, [app?.service, app?.name, app?.identifier, app?.path, app?.isPreview]);

    useEffect(() => {
      if (app?.isPreview && app?.url) {
        // A private app built on the phone has no query of its own yet.
        const next = tabAddress(app, isDevMode, themeMode, currentLang);
        // Already there (its first render): nothing to reset.
        if (next === null || next === url) return;
        // Built again, for the node GO uses.
        pageIsFromNode();
        forgetTabPublishes(app?.tabId);
        resetHistory();
        setUrl(next);
      }
    }, [app?.url, app?.isPreview]);

    const defaultUrl = useMemo(() => {
      return url;
    }, [url, isDevMode]);

    const refreshAppFunc = (e) => {
      const { tabId } = e.detail;
      if (tabId === app?.tabId) {
        forgetTabPublishes(tabId);
        // A preview (a private app) reloads its own address; building a
        // /render/<service>/<name> address would show its encrypted file.
        if (app?.isPreview && app?.url) {
          resetHistory();
          setUrl(
            buildPreviewUrl(app.url, {
              cacheBuster: Date.now(),
              language: currentLang,
              theme: themeMode,
            })
          );
          return;
        }
        if (isDevMode) {
          resetHistory();
          setUrl(
            buildPreviewUrl(app?.url, {
              cacheBuster: Date.now(),
              language: currentLang,
              theme: themeMode,
            })
          );
          return;
        }
        // Once the app has moved, Core reports the page with its fragment
        // (`/page#top`, or a hash router's `/#/search?q=a`), so GO's
        // parameters go before it. `time` is new on every Refresh, so the
        // address always changes and the page reloads.
        const constructUrl = renderUrl(
          path != null ? path : '',
          `theme=${themeMode}&lang=${currentLang}&identifier=${identifierParam(app?.identifier)}&time=${Date.now()}`
        );
        if (constructUrl) {
          pageIsFromNode();
          setUrl(constructUrl);
        }
      }
    };

    useEffect(() => {
      subscribeToEvent('refreshApp', refreshAppFunc);

      return () => {
        unsubscribeFromEvent('refreshApp', refreshAppFunc);
      };
    }, [app, path, isDevMode, themeMode, currentLang]);

    // Another node was chosen: the page is loaded again from it, with the
    // page it shows. One that is out of sight waits until it is opened.
    // An app that publishes is left alone: it would miss how that went, and
    // what did not go through is still in its form. Once a publish went
    // through it may go on with the next (a file, then its entry), so that
    // app is loaded again the next time it is opened.
    const outOfSight = hide || !onScreen;
    const publishes = useSyncExternalStore(subscribePublishWindow, () =>
      tabPublishState(app?.tabId)
    );
    useEffect(() => {
      if (outOfSight && publishes === 'published') {
        forgetTabPublishes(app?.tabId);
      }
    }, [app?.tabId, outOfSight, publishes]);
    const wait = outOfSight || publishes !== 'none';
    const pageIsFromNode = useReloadOnNodeChange(wait, () => {
      // A private app or a Dev Mode zip is built again for that node.
      if (app?.isPreview && app?.refreshFunc) {
        app.refreshFunc(app.tabId);
        return;
      }
      // Still loading: the page it was opened with.
      if (!showsOwnAddress && !path) {
        const next = tabAddress(app, isDevMode, themeMode, currentLang);
        if (next) setUrl(next);
        return;
      }
      refreshAppFunc({ detail: { tabId: app?.tabId } });
    });

    // Not on mount: the address the frame opens at carries both. These used
    // to find no address there yet; now the frame has it from the start.
    const pastMountRef = useRef(false);

    useEffect(() => {
      if (!pastMountRef.current) return;
      const iframe = iframeRef?.current;
      if (!iframe || !iframe?.src) return;

      try {
        const targetOrigin = new URL(iframe.src).origin;
        iframe.contentWindow?.postMessage(
          { action: 'THEME_CHANGED', theme: themeMode, requestedHandler: 'UI' },
          targetOrigin
        );
      } catch (err) {
        console.error('Failed to send theme change to iframe:', err);
      }
    }, [themeMode]);

    useEffect(() => {
      if (!pastMountRef.current) return;
      const iframe = iframeRef?.current;
      if (!iframe || !iframe?.src) return;

      try {
        const targetOrigin = new URL(iframe.src).origin;
        iframe.contentWindow?.postMessage(
          {
            action: 'LANGUAGE_CHANGED',
            language: currentLang,
            requestedHandler: 'UI',
          },
          targetOrigin
        );
      } catch (err) {
        console.error('Failed to send language change to iframe:', err);
      }
    }, [currentLang]);

    // After the two above, so their first run (the mount) passes.
    useEffect(() => {
      pastMountRef.current = true;
    }, []);

    const removeTrailingSlash = (str) => str.replace(/\/$/, '');

    const copyLinkFunc = (e) => {
      const { tabId } = e.detail;
      if (tabId === app?.tabId) {
        let link =
          QORTAL_PROTOCOL + app?.service + '/' + app?.name.replace(/ /g, '%20');
        if (path && path.startsWith('/')) {
          link = link + removeTrailingSlash(path);
        }
        if (path && !path.startsWith('/')) {
          link = link + '/' + removeTrailingSlash(path);
        }
        navigator.clipboard
          .writeText(link)
          .then(() => undefined)
          .catch((error) => {
            console.error('Failed to copy path:', error);
          });
      }
    };

    useEffect(() => {
      subscribeToEvent('copyLink', copyLinkFunc);

      return () => {
        unsubscribeFromEvent('copyLink', copyLinkFunc);
      };
    }, [app, path]);

    const receiveChunksFunc = useCallback(
      (e) => {
        const iframe = iframeRef?.current;
        if (!iframe || !iframe?.src) return;
        if (app?.tabId !== e.detail?.tabId) return;
        const publishLocation = e.detail?.publishLocation;
        const chunksSubmitted = e.detail?.chunksSubmitted;
        const totalChunks = e.detail?.totalChunks;
        const retry = e.detail?.retry;
        const filename = e.detail?.filename;
        try {
          if (publishLocation === undefined || publishLocation === null) return;
          const dataToBeSent = {};
          if (chunksSubmitted !== undefined && chunksSubmitted !== null) {
            dataToBeSent.chunks = chunksSubmitted;
          }
          if (totalChunks !== undefined && totalChunks !== null) {
            dataToBeSent.totalChunks = totalChunks;
          }
          if (retry !== undefined && retry !== null) {
            dataToBeSent.retry = retry;
          }
          if (filename !== undefined && filename !== null) {
            dataToBeSent.filename = filename;
          }
          const targetOrigin = new URL(iframe.src).origin;
          iframe.contentWindow?.postMessage(
            {
              action: 'PUBLISH_STATUS',
              publishLocation,
              ...dataToBeSent,
              requestedHandler: 'UI',
              processed: e.detail?.processed || false,
            },
            targetOrigin
          );
        } catch (err) {
          console.error('Failed to send status to iframe:', err);
        }
      },
      [iframeRef, app?.tabId]
    );

    useEffect(() => {
      subscribeToEvent('receiveChunks', receiveChunksFunc);

      return () => {
        unsubscribeFromEvent('receiveChunks', receiveChunksFunc);
      };
    }, [receiveChunksFunc]);

    // GO's publish window takes the app's own one off the screen meanwhile.
    useQappPublishWindowBridge(
      iframeRef as MutableRefObject<HTMLIFrameElement | null>,
      app?.tabId
    );

    // Function to navigate back in iframe
    const navigateBackInIframe = async () => {
      const iframe = iframeRef.current;
      if (iframe && iframe.contentWindow && history?.currentIndex > 0) {
        // Calculate the previous index and path
        const previousPageIndex = history.currentIndex - 1;
        const previousPath = history.customQDNHistoryPaths[previousPageIndex];
        let targetOrigin;
        try {
          targetOrigin = new URL(iframe.src).origin;
        } catch {
          return;
        }
        // Signal non-manual navigation
        iframe.contentWindow.postMessage(
          { action: 'PERFORMING_NON_MANUAL', currentIndex: previousPageIndex },
          targetOrigin
        );
        // Update the current index locally
        changeCurrentIndex(previousPageIndex);

        // Create a navigation promise with a 200ms timeout
        const navigationPromise = new Promise((resolve, reject) => {
          let stopListening = () => {};
          function handleNavigationSuccess(event) {
            if (
              event.source === iframe.contentWindow &&
              event.origin === targetOrigin &&
              event.data?.action === 'NAVIGATION_SUCCESS' &&
              event.data.path === previousPath
            ) {
              stopListening();
              resolve();
            }
          }

          stopListening = listenOnFrameWindow(
            frameWindow,
            'message',
            handleNavigationSuccess
          );

          // Timeout after 200ms if no response
          setTimeout(() => {
            stopListening();
            reject(
              new Error(
                t('core:message.error.navigation_timeout', {
                  postProcess: 'capitalizeFirstChar',
                })
              )
            );
          }, 200);
          // Send the navigation command after setting up the listener and timeout
          iframe.contentWindow.postMessage(
            {
              action: 'NAVIGATE_TO_PATH',
              path: previousPath,
              requestedHandler: 'UI',
            },
            targetOrigin
          );
        });

        // Execute navigation promise and handle timeout fallback
        try {
          await navigationPromise;
        } catch (error) {
          if (showsOwnAddress) {
            const ownUrl = ownAddressWithRoute(previousPath);
            if (ownUrl) setUrl(ownUrl);
            return;
          }
          const previousUrl = renderUrl(
            previousPath != null ? previousPath : '',
            `theme=${themeMode}&lang=${currentLang}&identifier=${identifierParam(app?.identifier)}&time=${Date.now()}&isManualNavigation=false`
          );
          if (previousUrl) setUrl(previousUrl);
          // iframeRef.current.contentWindow.location.href = previousPath; // Fallback URL update
        }
      }
    };

    const navigateBackAppFunc = (e) => {
      navigateBackInIframe();
    };

    useEffect(() => {
      if (!app?.tabId) return;
      subscribeToEvent(`navigateBackApp-${app?.tabId}`, navigateBackAppFunc);

      return () => {
        unsubscribeFromEvent(
          `navigateBackApp-${app?.tabId}`,
          navigateBackAppFunc
        );
      };
    }, [app, history, themeMode, currentLang]);

    const navigateToPathFunc = useCallback(
      async (e) => {
        const { path: targetPath = '' } = e.detail;
        // GO-21: the app itself may act on this path, so a traversal path is
        // never handed to it either.
        if (!isSafeQappPath(targetPath)) return;
        const iframe = iframeRef.current;
        if (!iframe?.contentWindow) return;

        let targetOrigin;
        try {
          targetOrigin = new URL(iframe.src).origin;
        } catch {
          return;
        }

        const navigationPromise = new Promise((resolve, reject) => {
          let stopListening = () => {};
          function handleNavigationSuccess(event) {
            if (
              event.source === iframe.contentWindow &&
              event.origin === targetOrigin &&
              event.data?.action === 'NAVIGATION_SUCCESS' &&
              event.data.path === targetPath
            ) {
              stopListening();
              resolve(undefined);
            }
          }

          stopListening = listenOnFrameWindow(
            frameWindow,
            'message',
            handleNavigationSuccess
          );

          setTimeout(() => {
            stopListening();
            reject(new Error('navigation_timeout'));
          }, 250);
          iframe.contentWindow.postMessage(
            {
              action: 'NAVIGATE_TO_PATH',
              path: targetPath,
              requestedHandler: 'UI',
            },
            targetOrigin
          );
        });

        try {
          await navigationPromise;
        } catch {
          if (showsOwnAddress) {
            const ownUrl = ownAddressWithRoute(targetPath);
            if (ownUrl) setUrl(ownUrl);
            return;
          }
          const targetUrl = renderUrl(
            `/${targetPath}`,
            `theme=${themeMode}&lang=${currentLang}&identifier=${identifierParam(app?.identifier)}&time=${Date.now()}&isManualNavigation=false`
          );
          if (targetUrl) setUrl(targetUrl);
        }
      },
      [app, frameWindow, iframeRef, showsOwnAddress, themeMode, currentLang]
    );

    // A message from GO itself (sendToApp in AppsDesktop), to the app's
    // own origin only. Q-Apps cannot raise GO's events.
    useEffect(() => {
      if (!app?.tabId) return;
      const eventName = `postToApp-${app.tabId}`;
      const postToApp = (e) => {
        const message = e.detail?.message;
        const iframe = (iframeRef as MutableRefObject<HTMLIFrameElement | null>)
          ?.current;
        if (!message || !iframe?.contentWindow) return;
        let targetOrigin;
        try {
          targetOrigin = new URL(iframe.src).origin;
        } catch {
          return;
        }
        iframe.contentWindow.postMessage(message, targetOrigin);
      };
      subscribeToEvent(eventName, postToApp);
      return () => unsubscribeFromEvent(eventName, postToApp);
    }, [app?.tabId, iframeRef]);

    useEffect(() => {
      if (!app?.tabId) return;
      subscribeToEvent(`navigateToPath-${app?.tabId}`, navigateToPathFunc);

      return () => {
        unsubscribeFromEvent(
          `navigateToPath-${app?.tabId}`,
          navigateToPathFunc
        );
      };
    }, [app?.tabId, navigateToPathFunc]);

    // Function to navigate back in iframe
    const navigateForwardInIframe = async () => {
      if (iframeRef.current && iframeRef.current.contentWindow) {
        const targetOrigin = iframeRef.current
          ? new URL(iframeRef.current.src).origin
          : '*';
        iframeRef.current.contentWindow.postMessage(
          { action: 'NAVIGATE_FORWARD' },
          targetOrigin
        );
      }
    };

    return (
      <Box
        sx={{
          display: 'flex',
          flex: 1,
          flexDirection: 'column',
          height: '100%',
          minHeight: 0,
          overflow: 'hidden',
          overflowAnchor: 'none',
          overscrollBehavior: 'none',
          position: 'relative',
          width: '100%',
        }}
      >
        <iframe
          ref={iframeRef}
          style={{
            border: 'none',
            contain: 'layout paint style',
            display: 'block',
            height: '100%',
            inset: 0,
            isolation: 'isolate',
            minHeight: 0,
            overflow: 'hidden',
            overflowAnchor: 'none',
            overscrollBehavior: 'none',
            position: 'absolute',
            width: '100%',
          }}
          id="browser-iframe"
          // Lets a background player notification tap find this tab.
          data-tab-id={app?.tabId}
          tabIndex={-1}
          // No src attribute until there is an address (as React does for
          // ''), without React's empty-src warning.
          src={defaultUrl || undefined}
          sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals"
          allow="fullscreen; clipboard-read; clipboard-write; screen-wake-lock"
        />
      </Box>
    );
  }
);

// A forwardRef's render function has no name of its own: without this the
// measurement build's commit inspector (tools/perf/goPerfHook.js) shows it as
// "Anonymous".
AppViewer.displayName = 'AppViewer';
