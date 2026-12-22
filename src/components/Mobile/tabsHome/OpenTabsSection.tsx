import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Box,
  Button,
  ButtonBase,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ClearAllRoundedIcon from '@mui/icons-material/ClearAllRounded';
import LayersRoundedIcon from '@mui/icons-material/LayersRounded';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import { extractComponents } from '../../../utils/qortalLink/parseQortalLink';
import {
  filterAppTabsForMobile,
  isQChatOpenTab,
} from '../../../utils/openQChatTab';
import { executeEvent } from '../../../utils/events';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';
import { isGoLayout } from '../../../layout/goLayout';
import { normalizeQortalInput } from '../appsDashboardSearch';
import { getOpenTabKey } from '../mobileTabOrganization';
import { useMobileTabOrganization } from '../useMobileTabOrganization';
import {
  closeAllOpenTabs,
  closeOpenTab,
  openOrSelectTab,
  useOpenTabs,
  type OpenTab,
} from '../useOpenTabs';
import { MobileTabOptionsDialog } from '../MobileTabOptionsDialog';
import { MobileTabAppDetailsDialog } from '../MobileTabAppDetailsDialog';
import { MOBILE_TABS_DIALOG_Z } from '../mobileLayout';
import { buildTabQortalUrl } from '../tabQortalLink';
import { TabPreviewCard } from './TabPreviewCard';
import { useShownWindows } from './useShownWindows';
import { groupTabsIntoStacks, type TabStack } from './tabStacks';
import { measureBoxes, playFlip } from './flip';
import { tabsCardColumnsTemplate } from './goTabsGrid';
import { useLongPressReorder } from './useLongPressReorder';

const CARD_ATTR = 'data-open-tab';
const FLIP_STALE_MS = 1400;

type OpenTabsSectionProps = {
  /** The Apps window and this section are on screen. */
  isVisible: boolean;
  /** The last open tab closed while this section was on screen. */
  onEmpty: () => void;
  /** The empty state's button: to the Pinned section. */
  onShowPinned: () => void;
};

type Renaming =
  | { kind: 'tab'; tab: OpenTab; value: string }
  | { kind: 'folder'; id: string; value: string };

/**
 * GO: the Apps window's Open tabs section. Every open Q-App or website is a
 * card with a picture of its page (several windows of one app share a
 * card); tap one to go back to it, × closes it, Close all closes every tab
 * but the locked ones. Long-press a card for its options: rename it,
 * change its qortal:// address, put it in a folder of the pinned apps, or
 * see the app's details.
 */
function OpenTabsSectionInner({
  isVisible,
  onEmpty,
  onShowPinned,
}: OpenTabsSectionProps) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const org = useMobileTabOrganization();
  // The Hub's grids follow orientation; GO's follow the width (goTabsGrid).
  const isLandscape = useMediaQuery('(orientation: landscape)');
  const goGrid = isGoLayout();
  const { tabs: rawTabs, selectedTab: rawSelectedTab } = useOpenTabs();
  const tabs = useMemo(() => filterAppTabsForMobile(rawTabs), [rawTabs]);
  const selectedTab =
    rawSelectedTab && !isQChatOpenTab(rawSelectedTab) ? rawSelectedTab : null;

  const stacks = useMemo(
    () => groupTabsIntoStacks(tabs, selectedTab?.tabId ?? null),
    [selectedTab?.tabId, tabs]
  );
  const { shownFor, pick } = useShownWindows(isVisible);

  const cardsRef = useRef<HTMLDivElement | null>(null);
  // State too: the grid comes and goes (first tab, last tab) and the long
  // press listeners must follow it.
  const [cardsEl, setCardsEl] = useState<HTMLDivElement | null>(null);
  const bindCards = useCallback((node: HTMLDivElement | null) => {
    cardsRef.current = node;
    setCardsEl(node);
  }, []);
  const pendingCardFlip = useRef<{
    at: number;
    boxes: Map<string, DOMRect>;
  } | null>(null);
  const [closingStackKeys, setClosingStackKeys] = useState<Set<string>>(
    () => new Set()
  );

  const [optionsTab, setOptionsTab] = useState<OpenTab | null>(null);
  const [detailsTab, setDetailsTab] = useState<OpenTab | null>(null);
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const [address, setAddress] = useState<{
    tab: OpenTab;
    value: string;
  } | null>(null);
  // Keeps a dialog's text while it fades out after a close.
  const lastRenaming = useRef(renaming);
  if (renaming) lastRenaming.current = renaming;
  const lastAddress = useRef(address);
  if (address) lastAddress.current = address;

  // A change in which tabs are open plays the cards' glide into place.
  const tabsKey = tabs.map((tab) => tab.tabId).join('|');
  useLayoutEffect(() => {
    const before = pendingCardFlip.current;
    pendingCardFlip.current = null;
    if (before && performance.now() - before.at < FLIP_STALE_MS) {
      playFlip(cardsRef.current, CARD_ATTR, before.boxes, { duration: 300 });
    }
    setClosingStackKeys((prev) => {
      if (prev.size === 0) return prev;
      const open = new Set(stacks.map((stack) => stack.key));
      const next = new Set([...prev].filter((key) => open.has(key)));
      return next.size === prev.size ? prev : next;
    });
    // Only a change in which tabs are open plays it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabsKey]);

  // The last tab closed while the section shows: the window moves on.
  const hadTabsRef = useRef(tabs.length > 0);
  const onEmptyRef = useRef(onEmpty);
  onEmptyRef.current = onEmpty;
  useEffect(() => {
    const hadTabs = hadTabsRef.current;
    hadTabsRef.current = tabs.length > 0;
    if (hadTabs && tabs.length === 0 && isVisible) onEmptyRef.current();
  }, [isVisible, tabs.length]);

  // Leaving the window drops what was open over the cards.
  useEffect(() => {
    if (isVisible) return;
    setOptionsTab(null);
    setDetailsTab(null);
    setRenaming(null);
    setAddress(null);
  }, [isVisible]);

  useLongPressReorder({
    container: cardsEl,
    itemAttr: CARD_ATTR,
    enabled: isVisible,
    allowDrag: false,
    onMenu: (stackKey) => {
      const stack = stacks.find((item) => item.key === stackKey);
      if (stack) setOptionsTab(shownFor(stack));
    },
    onMove: () => undefined,
    onDrop: () => undefined,
  });

  const measureCards = () => {
    pendingCardFlip.current = {
      at: performance.now(),
      boxes: measureBoxes(cardsRef.current, CARD_ATTR),
    };
  };

  const closeOneTab = (tab: OpenTab) => {
    measureCards();
    closeOpenTab(String(tab.tabId || ''));
  };

  // Closing a card closes its last window with the card; with several
  // windows the card stays and shows the next one.
  const closeStack = (stack: TabStack) => {
    if (stack.tabs.length > 1) {
      closeOneTab(shownFor(stack));
      return;
    }
    // A locked tab asks first and may stay open: no shrink-away, or a
    // Cancel would leave its card hidden until the open tabs change.
    if (stack.tabs.some((tab) => tab.lock)) {
      stack.tabs.forEach((tab) => closeOneTab(tab));
      return;
    }
    if (closingStackKeys.has(stack.key)) return;
    setClosingStackKeys((prev) => new Set(prev).add(stack.key));
    window.setTimeout(() => {
      measureCards();
      stack.tabs.forEach((tab) => closeOpenTab(String(tab.tabId || '')));
    }, 170);
  };

  const closeDialogs = useCallback(() => {
    setRenaming(null);
    setAddress(null);
  }, []);
  useCloseWithGoWindows(Boolean(renaming || address), closeDialogs);

  // Back closes the dialog on top first: a name or address being edited,
  // then the details, then the options. MUI's own dialogs have no back.
  useAndroidBack(
    () => {
      if (renaming || address) {
        closeDialogs();
        return true;
      }
      if (detailsTab) {
        setDetailsTab(null);
        return true;
      }
      if (optionsTab) {
        setOptionsTab(null);
        return true;
      }
      return false;
    },
    {
      priority: BACK_PRIORITY.dialog,
      enabled: Boolean(renaming || address || detailsTab || optionsTab),
    }
  );

  const commitRename = () => {
    const current = renaming;
    setRenaming(null);
    if (!current || !current.value.trim()) return;
    if (current.kind === 'folder') {
      void org.renameFolder(current.id, current.value);
    } else {
      void org.renameTab(current.tab, current.value);
    }
  };

  const parsedAddress = address
    ? extractComponents(normalizeQortalInput(address.value))
    : null;
  const commitAddress = () => {
    const current = address;
    if (!current || !parsedAddress) return;
    setAddress(null);
    void org.updateTabAddress(current.tab, parsedAddress);
  };

  const tellAddedTo = (folderId: string) => {
    const folder = org.folders.find((item) => item.id === folderId);
    if (!folder) return;
    executeEvent('openGlobalSnackBar', {
      message: t('core:tabs_home.added_to_folder', {
        name: folder.name,
        postProcess: 'capitalizeFirstChar',
      }),
      type: 'success',
    });
  };

  const renameText = renaming ?? lastRenaming.current;
  const addressText = address ?? lastAddress.current;
  const activeWindowId = selectedTab?.tabId ? String(selectedTab.tabId) : null;

  return (
    <Box sx={{ pt: 0.5 }}>
      {tabs.length > 0 ? (
        <>
          <Box
            sx={{
              alignItems: 'center',
              display: 'flex',
              gap: 1,
              justifyContent: 'space-between',
              mb: 1.25,
              px: 0.5,
            }}
          >
            <Box
              sx={{
                alignItems: 'center',
                display: 'flex',
                gap: 0.75,
                minWidth: 0,
              }}
            >
              <Typography noWrap sx={{ fontSize: 15, fontWeight: 700 }}>
                {t('core:tabs_home.open_tabs', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Typography>
              <Box
                component="span"
                sx={{
                  backgroundColor: alpha(theme.palette.primary.main, 0.16),
                  borderRadius: 999,
                  color: 'primary.main',
                  flexShrink: 0,
                  fontSize: 12,
                  fontWeight: 700,
                  lineHeight: '20px',
                  minWidth: 20,
                  px: 0.75,
                  textAlign: 'center',
                }}
              >
                {tabs.length}
              </Box>
            </Box>
            <ButtonBase
              onClick={() => closeAllOpenTabs()}
              sx={{
                alignItems: 'center',
                borderRadius: 999,
                color: 'error.main',
                display: 'inline-flex',
                flexShrink: 0,
                fontSize: 13,
                fontWeight: 600,
                gap: 0.4,
                px: 1,
                py: 0.5,
                '&:active': {
                  backgroundColor: alpha(theme.palette.error.main, 0.12),
                },
              }}
            >
              <ClearAllRoundedIcon sx={{ fontSize: 18 }} />
              {t('core:tabs_home.close_all', {
                postProcess: 'capitalizeFirstChar',
              })}
            </ButtonBase>
          </Box>
          <Box
            ref={bindCards}
            sx={{
              display: 'grid',
              // The template's 50% - 5px keeps two cards on the narrowest
              // phones with this 10 px column gap.
              gap: '14px 10px',
              gridTemplateColumns: tabsCardColumnsTemplate(goGrid, isLandscape),
              position: 'relative',
              userSelect: 'none',
              WebkitTouchCallout: 'none',
              WebkitUserSelect: 'none',
            }}
          >
            {stacks.map((stack, index) => {
              const shown = shownFor(stack);
              return (
                <Box
                  key={stack.key}
                  {...{ [CARD_ATTR]: stack.key }}
                  sx={{ minWidth: 0 }}
                >
                  <TabPreviewCard
                    activeWindowId={activeWindowId}
                    closeLabel={t('core:tabs_home.close_tab', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                    closing={closingStackKeys.has(stack.key)}
                    colorKey={org.getTabTitle(stack.lead)}
                    index={index}
                    isActive={selectedTab?.tabId === shown.tabId}
                    onClose={(event) => {
                      event.stopPropagation();
                      closeStack(stack);
                    }}
                    onPickWindow={(tab) => pick(stack.key, tab)}
                    onSelect={() => openOrSelectTab(shown)}
                    tab={shown}
                    title={org.getTabTitle(shown)}
                    windowLabel={(position) =>
                      t('core:tabs_home.window_n', {
                        amount: position,
                        postProcess: 'capitalizeFirstChar',
                      })
                    }
                    windows={stack.tabs}
                  />
                </Box>
              );
            })}
          </Box>
        </>
      ) : (
        <Box
          sx={{
            alignItems: 'center',
            display: 'flex',
            flexDirection: 'column',
            gap: 1.25,
            px: 2,
            py: 5,
            textAlign: 'center',
          }}
        >
          <Box
            sx={{
              alignItems: 'center',
              backgroundColor: alpha(theme.palette.primary.main, 0.12),
              borderRadius: '18px',
              color: 'primary.main',
              display: 'flex',
              height: 58,
              justifyContent: 'center',
              mb: 0.5,
              width: 58,
            }}
          >
            <LayersRoundedIcon sx={{ fontSize: 30 }} />
          </Box>
          <Typography sx={{ fontSize: 17, fontWeight: 700 }}>
            {t('core:tabs_home.no_open_tabs', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Typography>
          <Typography
            sx={{ color: 'text.secondary', fontSize: 13.5, maxWidth: 300 }}
          >
            {t('core:tabs_home.no_open_tabs_hint', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Typography>
          <Button
            onClick={onShowPinned}
            startIcon={<PushPinRoundedIcon />}
            sx={{ borderRadius: 999, mt: 1, px: 2.5 }}
            variant="contained"
          >
            {t('core:tabs_home.go_to_pinned', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Button>
        </Box>
      )}

      <MobileTabOptionsDialog
        currentFolderId={
          optionsTab ? (org.getFolderForTab(optionsTab)?.id ?? null) : null
        }
        folders={org.folders}
        hasCustomLabel={
          optionsTab
            ? Boolean(
                org.organization.tabOverrides[getOpenTabKey(optionsTab)]
                  ?.customLabel
              )
            : false
        }
        onAddToFolder={(folderId) => {
          const tab = optionsTab;
          setOptionsTab(null);
          if (!tab) return;
          void org.addTabToFolder(tab, folderId).then((added) => {
            if (added) tellAddedTo(folderId);
          });
        }}
        onChangeAddress={() => {
          const tab = optionsTab;
          setOptionsTab(null);
          if (!tab || tab.internal) return;
          setAddress({ tab, value: buildTabQortalUrl(tab) });
        }}
        onClose={() => setOptionsTab(null)}
        onCreateFolder={() => {
          const tab = optionsTab;
          setOptionsTab(null);
          if (!tab) return;
          const name = t('core:tabs_home.new_folder_name', {
            postProcess: 'capitalizeFirstChar',
          });
          void org.createFolder(name, tab).then((id) => {
            if (id) setRenaming({ kind: 'folder', id, value: name });
          });
        }}
        onRemoveFromFolder={() => {
          if (optionsTab) void org.removeTabFromFolder(optionsTab);
          setOptionsTab(null);
        }}
        onRename={() => {
          const tab = optionsTab;
          setOptionsTab(null);
          if (!tab) return;
          setRenaming({ kind: 'tab', tab, value: org.getTabTitle(tab) });
        }}
        onRestoreName={() => {
          if (optionsTab) void org.restoreTabName(optionsTab);
          setOptionsTab(null);
        }}
        onShowDetails={() => {
          const tab = optionsTab;
          setOptionsTab(null);
          if (tab) setDetailsTab(tab);
        }}
        open={Boolean(optionsTab)}
        tab={optionsTab}
        tabTitle={optionsTab ? org.getTabTitle(optionsTab) : ''}
      />

      <MobileTabAppDetailsDialog
        displayTitle={detailsTab ? org.getTabTitle(detailsTab) : ''}
        onClose={() => setDetailsTab(null)}
        onOpenTabOptions={(tab) => {
          setDetailsTab(null);
          setOptionsTab(tab);
        }}
        open={Boolean(detailsTab)}
        tab={detailsTab}
      />

      <Dialog
        fullWidth
        maxWidth="xs"
        onClose={() => setRenaming(null)}
        open={Boolean(renaming)}
        sx={{ zIndex: MOBILE_TABS_DIALOG_Z }}
      >
        <DialogTitle>
          {renameText?.kind === 'folder'
            ? t('core:tabs_home.rename_folder', {
                postProcess: 'capitalizeFirstChar',
              })
            : t('core:tabs_home.rename_app', {
                postProcess: 'capitalizeFirstChar',
              })}
        </DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            label={
              renameText?.kind === 'folder'
                ? t('core:tabs_home.folder_name', {
                    postProcess: 'capitalizeFirstChar',
                  })
                : t('core:tabs_home.app_name', {
                    postProcess: 'capitalizeFirstChar',
                  })
            }
            margin="dense"
            onChange={(event) =>
              setRenaming((prev) =>
                prev ? { ...prev, value: event.target.value } : prev
              )
            }
            onFocus={(event) => event.target.select()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitRename();
            }}
            value={renameText?.value ?? ''}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenaming(null)}>
            {t('core:action.cancel', { postProcess: 'capitalizeFirstChar' })}
          </Button>
          <Button onClick={commitRename}>
            {t('core:action.save', { postProcess: 'capitalizeFirstChar' })}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        fullWidth
        maxWidth="sm"
        onClose={() => setAddress(null)}
        open={Boolean(address)}
        sx={{
          zIndex: MOBILE_TABS_DIALOG_Z,
          // Above the keyboard on a phone.
          '& .MuiDialog-container': { alignItems: 'flex-start' },
        }}
      >
        <DialogTitle>
          {t('core:tabs_home.change_address', {
            postProcess: 'capitalizeFirstChar',
          })}
        </DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            error={Boolean(address?.value.trim()) && !parsedAddress}
            fullWidth
            label={t('core:bookmarks.qortal_link', {
              postProcess: 'capitalizeFirstChar',
            })}
            margin="dense"
            onChange={(event) =>
              setAddress((prev) =>
                prev ? { ...prev, value: event.target.value } : prev
              )
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitAddress();
            }}
            placeholder="qortal://APP/Name/path"
            value={addressText?.value ?? ''}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAddress(null)}>
            {t('core:action.cancel', { postProcess: 'capitalizeFirstChar' })}
          </Button>
          <Button disabled={!parsedAddress} onClick={commitAddress}>
            {t('core:action.save', { postProcess: 'capitalizeFirstChar' })}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** Memoized: its own tabs and launcher keep it live; the library hands it
 * a visibility flag and stable callbacks. */
export const OpenTabsSection = memo(OpenTabsSectionInner);
