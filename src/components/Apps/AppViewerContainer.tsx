import { forwardRef, memo, useSyncExternalStore } from 'react';
import { Box } from '@mui/material';
import { AppViewer } from './AppViewer';
import Frame from 'react-frame-component';
import { appChromeOffsetPx } from '../Desktop/CustomTitleBar';
import { usePageVisible } from '../../hooks/usePageVisible';
import { useAppOutsideStrip } from '../../hooks/useAppsOutsideStrip';
import { executeEvent } from '../../utils/events';

// Whether a frame (a Q-App's video) is fullscreen. Subscribed, so the
// background pause below follows it without a render from the parent.
const subscribeFullscreen = (onChange: () => void) => {
  if (typeof document === 'undefined') return () => {};
  document.addEventListener('fullscreenchange', onChange);
  return () => document.removeEventListener('fullscreenchange', onChange);
};
const NO_SUBSCRIPTION = () => () => {};
const isFrameFullscreen = () =>
  typeof document !== 'undefined' &&
  document.fullscreenElement?.tagName === 'IFRAME';
const NOT_FULLSCREEN = () => false;

type AppViewerContainerProps = {
  app: any;
  isSelected: boolean;
  hide: boolean;
  /**
   * False while another section (Home, Chat) is in front: the selected tab
   * stays as it is there, out of sight.
   */
  onScreen?: boolean;
  isDevMode: boolean;
  customHeight?: string;
  fillParent?: boolean;
  /**
   * Shown outside the Q-App tabs (Q-Manager in a group, the wallets app),
   * where the account panel can't see it.
   */
  outsideStrip?: boolean;
};

const AppViewerContainerInner = forwardRef<
  HTMLIFrameElement,
  AppViewerContainerProps
>(
  (
    {
      app,
      isSelected,
      hide,
      onScreen = true,
      isDevMode,
      customHeight,
      fillParent = false,
      outsideStrip = false,
    },
    ref
  ) => {
    // The account panel reloads it after a name switch, like a Q-App tab: it
    // may hold the name it was given (GET_PRIMARY_NAME, GET_USER_ACCOUNT).
    useAppOutsideStrip(outsideStrip ? app?.tabId : null, () =>
      executeEvent('refreshApp', { tabId: app?.tabId })
    );
    // Q-App frames are cross-origin, so the phone's page-visibility override
    // does not reach them: while native keep-alive holds the WebView visible in
    // the background, the open Q-App would keep rendering. While GO is off
    // screen (phone only; usePageVisible is always true elsewhere) the frame
    // gets the same display:none an inactive tab gets. That stops its
    // rendering and animation frames and keeps the document loaded, so state
    // and media survive (audio keeps playing); its timers and network keep
    // running. Restored on the next foreground. While a frame is fullscreen
    // (a Q-App video) nothing is hidden.
    const pageVisible = usePageVisible();
    // Read only while GO is off screen, the one time it matters: on screen
    // nothing is subscribed, so a video entering or leaving full screen does
    // not render every open Q-App's viewer at that moment.
    const frameFullscreen = useSyncExternalStore(
      pageVisible ? NO_SUBSCRIPTION : subscribeFullscreen,
      pageVisible ? NOT_FULLSCREEN : isFrameFullscreen,
      NOT_FULLSCREEN
    );
    const pausedInBackground = !pageVisible && !frameFullscreen;
    const isHidden = !isSelected || hide || pausedInBackground;
    const frameHeight = customHeight || `calc(100dvh - ${appChromeOffsetPx})`;
    const fillShell = fillParent;

    return (
      <Box
        sx={{
          display: isHidden ? 'none' : 'flex',
          flex: fillShell ? 1 : undefined,
          flexDirection: 'column',
          height: fillShell ? '100%' : frameHeight,
          minHeight: 0,
          overflow: 'hidden',
          position: 'relative',
          width: '100%',
          ...(!fillShell && isHidden
            ? {
                left: '-200vw',
                position: 'absolute',
                top: 0,
              }
            : {}),
        }}
      >
        <Frame
          id={`browser-iframe-${app?.tabId}`}
          head={
            <>
              <style>
                {`
              html,
              body {
                height: 100%;
                margin: 0;
                padding: 0;
                overflow: hidden;
                overscroll-behavior: none;
                overflow-anchor: none;
                position: fixed;
                inset: 0;
                width: 100%;
              }
              .frame-root,
              .frame-content {
                display: flex;
                flex-direction: column;
                height: 100%;
                min-height: 0;
                overflow: hidden;
                overscroll-behavior: none;
                overflow-anchor: none;
                width: 100%;
              }
              * {
                box-sizing: border-box;
                -ms-overflow-style: none;
                scrollbar-width: none;
              }
              *::-webkit-scrollbar {
                display: none;
              }
            `}
              </style>
            </>
          }
          style={{
            border: 'none',
            contain: 'layout paint style',
            display: 'block',
            flex: fillShell ? '1 1 auto' : undefined,
            height: fillShell ? '100%' : frameHeight,
            isolation: 'isolate',
            minHeight: fillShell ? 0 : undefined,
            overflow: 'hidden',
            overflowAnchor: 'none',
            overscrollBehavior: 'none',
            width: '100%',
          }}
          tabIndex={-1}
        >
          <AppViewer
            app={app}
            hide={!isSelected || hide}
            isDevMode={isDevMode}
            onScreen={onScreen}
            ref={ref}
          />
        </Frame>
      </Box>
    );
  }
);

AppViewerContainerInner.displayName = 'AppViewerContainer';

/**
 * Memoized: AppsDesktop renders for every tab change, mode and status, and
 * each open Q-App's frame, its viewer and the message listener under it
 * re-rendered with it. An open Q-App's viewer now renders only when its own
 * props change (AppsDesktop hands it the tab object it keeps, a stable ref
 * and plain values), or when its own state, context or subscriptions do.
 */
const AppViewerContainer = memo(AppViewerContainerInner);

export default AppViewerContainer;
