import { Box, ButtonBase, Typography, useTheme } from '@mui/material';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import SouthWestRoundedIcon from '@mui/icons-material/SouthWestRounded';
import ShoppingBagRoundedIcon from '@mui/icons-material/ShoppingBagRounded';
import { alpha } from '@mui/material/styles';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParkedAtomValue } from '../../../hooks/useParkedAtomValue';
import { balanceAtom, userInfoAtom } from '../../../atoms/global';
import { getBaseApiReact } from '../../../App';
import { executeEvent } from '../../../utils/events';
import {
  afterNextPaint,
  onVisibleAfterNextPaint,
} from '../../../utils/afterNextPaint';
import { useEffectOnKeyChange } from '../../../hooks/useEffectOnKeyChange';
import { useTranslation } from 'react-i18next';
import { DashboardUtilityPanel } from './DashboardUtilityPanel';
import { WalletActionButton } from './WalletActionButton';
import { WalletActivityHistory } from './WalletActivityHistory';
import {
  HOME_WIDE_DASHBOARD_MIN_WIDTH_PX,
  WALLET_ACTIVITY_RECENT_PAYMENT_FETCH_LIMIT,
} from './homeDesktopConstants';
import type { WalletActivityEntry, WalletActivityTransaction } from './types';
import {
  formatWalletActivityAmount,
  formatWalletActivityRelativeTime,
  getWalletActivityCreatorAddress,
  getWalletActivityRecipientAddress,
  isWalletActivityTimestampRecent,
} from './utils';

const HOME_RIGHT_RAIL_DATA_ATTR = '[data-home-right-rail]';
const WALLET_ACTIVITY_RELATIVE_TIME_TICK_MS = 60_000;
// Home shown again within this long, with the balance unchanged, keeps the
// entry it has: a payment changes the balance, which reloads it.
const WALLET_ACTIVITY_RESHOW_RELOAD_MS = 60_000;

function getRightRailRectFromElement(element: HTMLElement | null) {
  if (!element) return null;
  if (
    typeof window !== 'undefined' &&
    !window.matchMedia(`(min-width: ${HOME_WIDE_DASHBOARD_MIN_WIDTH_PX}px)`)
      .matches
  ) {
    return null;
  }
  const rail = element.closest(HOME_RIGHT_RAIL_DATA_ATTR);
  if (!rail) return null;
  return rail.getBoundingClientRect();
}

export const HomeDesktopWalletActivity = () => {
  const theme = useTheme();
  const userInfo = useParkedAtomValue(userInfoAtom);
  const balance = useParkedAtomValue(balanceAtom);
  const userAddress = userInfo?.address;
  const { i18n, t } = useTranslation(['core', 'group', 'auth']);
  const td = useCallback(
    (key: string, defaultValue: string) =>
      t(`group:dashboard.${key}`, { defaultValue }),
    [t]
  );

  const tDashboard = useCallback(
    (key: string, options?: { count?: number }) =>
      t(`group:dashboard.${key}`, options),
    [t]
  );

  const walletActivityNameCacheRef = useRef<Record<string, string>>({});
  const lastWalletActivityBalanceRef = useRef<string | null>(null);
  const [recentWalletActivity, setRecentWalletActivity] =
    useState<WalletActivityEntry | null>(null);
  const [isWalletActivityLoading, setIsWalletActivityLoading] = useState(false);
  const [walletActivityRelativeTimeNow, setWalletActivityRelativeTimeNow] =
    useState(() => Date.now());
  // The time the relative time was last moved to, and whether a tick was
  // skipped in the background since: refs, which outlive Home's <Activity>.
  const relativeTimeShownAtRef = useRef(walletActivityRelativeTimeNow);
  const relativeTickSkippedRef = useRef(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const toggleHistory = useCallback(
    () => setIsHistoryOpen((current) => !current),
    []
  );

  const walletActivitySecondaryTextColor = alpha(
    theme.palette.text.primary,
    0.6
  );

  const handleOpenReceiveQort = useCallback(
    (target: HTMLElement | null) => {
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const rightRailRect = getRightRailRectFromElement(target);
      executeEvent('openReceiveQortInternal', {
        address: userAddress ?? '',
        anchorRect: {
          height: rect.height,
          left: rect.left,
          top: rect.top,
          width: rect.width,
        },
        targetRect: rightRailRect
          ? {
              height: rightRailRect.height,
              left: rightRailRect.left,
              top: rightRailRect.top,
              width: rightRailRect.width,
            }
          : null,
      });
    },
    [userAddress]
  );

  const handleOpenWalletActivityCounterparty = useCallback(
    (address: string) => {
      if (!address) return;
      executeEvent('openUserLookupDrawer', {
        addressOrName: address,
      });
    },
    []
  );

  const resolveWalletActivityAddressLabel = useCallback(
    async (address: string) => {
      if (!address) {
        return td('wallet_activity_unknown_address', 'Unknown address');
      }

      const cachedSenderName = walletActivityNameCacheRef.current[address];
      if (cachedSenderName !== undefined) {
        return cachedSenderName || address;
      }

      try {
        const response = await fetch(
          `${getBaseApiReact()}/names/primary/${address}`
        );
        const responseData = await response.json();
        const senderName =
          response.ok && responseData?.name ? responseData.name : '';
        walletActivityNameCacheRef.current[address] = senderName || '';
        return senderName || address;
      } catch (error) {
        console.error(
          'Failed to resolve wallet activity participant name:',
          error
        );
        walletActivityNameCacheRef.current[address] = '';
        return address;
      }
    },
    [td]
  );

  const fetchWalletActivityTransactionBySignature = useCallback(
    async (signature?: string) => {
      if (!signature) return null;

      try {
        const response = await fetch(
          `${getBaseApiReact()}/transactions/signature/${encodeURIComponent(signature)}`
        );

        if (!response.ok) return null;

        const responseData = await response.json();
        return responseData && typeof responseData === 'object'
          ? (responseData as WalletActivityTransaction)
          : null;
      } catch (error) {
        console.error(
          'Failed to load wallet activity transaction by signature:',
          error
        );
        return null;
      }
    },
    []
  );

  const buildWalletActivityEntry = useCallback(
    async (transaction: WalletActivityTransaction | null | undefined) => {
      if (!transaction || !userAddress) return null;

      let resolvedTransaction = transaction;
      let creatorAddress = getWalletActivityCreatorAddress(resolvedTransaction);
      let recipientAddress =
        getWalletActivityRecipientAddress(resolvedTransaction);

      if (
        (!creatorAddress || !recipientAddress) &&
        resolvedTransaction.signature
      ) {
        const fullTransaction = await fetchWalletActivityTransactionBySignature(
          resolvedTransaction.signature
        );

        if (fullTransaction) {
          resolvedTransaction = {
            ...resolvedTransaction,
            ...fullTransaction,
            timestamp:
              resolvedTransaction.timestamp ?? fullTransaction.timestamp,
          };
          creatorAddress = getWalletActivityCreatorAddress(resolvedTransaction);
          recipientAddress =
            getWalletActivityRecipientAddress(resolvedTransaction);
        }
      }

      const timestamp = Number(resolvedTransaction.timestamp);
      const amount = Number(resolvedTransaction.amount);
      const isOutgoing = creatorAddress === userAddress;
      const isIncoming = recipientAddress === userAddress;

      if (
        !Number.isFinite(timestamp) ||
        !Number.isFinite(amount) ||
        (!isIncoming && !isOutgoing) ||
        !isWalletActivityTimestampRecent(timestamp)
      ) {
        return null;
      }

      const counterpartyAddress = isOutgoing
        ? recipientAddress
        : creatorAddress;

      if (!counterpartyAddress) return null;

      const counterpartyLabel =
        await resolveWalletActivityAddressLabel(counterpartyAddress);

      const direction = isOutgoing ? 'outgoing' : 'incoming';
      return {
        amount,
        counterpartyAddress,
        counterpartyLabel,
        direction,
        signature: resolvedTransaction.signature,
        timestamp,
      } satisfies WalletActivityEntry;
    },
    [
      fetchWalletActivityTransactionBySignature,
      resolveWalletActivityAddressLabel,
      userAddress,
    ]
  );

  /** Resolves true when the node answered. */
  const loadRecentWalletActivity = useCallback(async (): Promise<boolean> => {
    if (!userAddress) {
      setRecentWalletActivity(null);
      setIsWalletActivityLoading(false);
      return false;
    }

    setIsWalletActivityLoading(true);

    try {
      const response = await fetch(
        `${getBaseApiReact()}/transactions/search?txType=PAYMENT&address=${userAddress}&confirmationStatus=CONFIRMED&limit=${WALLET_ACTIVITY_RECENT_PAYMENT_FETCH_LIMIT}&reverse=true`
      );

      if (!response.ok) {
        throw new Error('Failed to fetch wallet activity payments');
      }

      const responseData = await response.json();
      const latestRelevantPayment = Array.isArray(responseData)
        ? responseData.find(
            (transaction: WalletActivityTransaction) =>
              (getWalletActivityCreatorAddress(transaction) === userAddress ||
                getWalletActivityRecipientAddress(transaction) ===
                  userAddress) &&
              Number.isFinite(Number(transaction?.timestamp)) &&
              isWalletActivityTimestampRecent(Number(transaction.timestamp))
          )
        : null;

      const recentEntry = await buildWalletActivityEntry(latestRelevantPayment);
      setRecentWalletActivity((currentEntry) => {
        if (!recentEntry) {
          return currentEntry &&
            isWalletActivityTimestampRecent(currentEntry.timestamp)
            ? currentEntry
            : null;
        }

        if (
          currentEntry &&
          isWalletActivityTimestampRecent(currentEntry.timestamp) &&
          currentEntry.timestamp > recentEntry.timestamp
        ) {
          return currentEntry;
        }

        return recentEntry;
      });
      return true;
    } catch (error) {
      console.error('Failed to load recent wallet activity:', error);
      setRecentWalletActivity((currentEntry) =>
        currentEntry && isWalletActivityTimestampRecent(currentEntry.timestamp)
          ? currentEntry
          : null
      );
      return false;
    } finally {
      setIsWalletActivityLoading(false);
    }
  }, [buildWalletActivityEntry, userAddress]);

  // "5 minutes ago": a tick a minute while GO is on screen, none in the
  // background, and the tick it missed right after the first frame back.
  // Missed: skipped in the background, or a minute gone by with no tick
  // (Home hidden, whose <Activity> stops this interval, or the interval
  // held while GO was in the background).
  useEffect(() => {
    const tick = () => {
      relativeTickSkippedRef.current = false;
      const now = Date.now();
      relativeTimeShownAtRef.current = now;
      setWalletActivityRelativeTimeNow(now);
    };
    const missedTick = () =>
      relativeTickSkippedRef.current ||
      Date.now() - relativeTimeShownAtRef.current >=
        WALLET_ACTIVITY_RELATIVE_TIME_TICK_MS;
    const catchUp = () => {
      if (missedTick()) tick();
    };
    const intervalId = window.setInterval(() => {
      if (document.hidden) {
        relativeTickSkippedRef.current = true;
        return;
      }
      tick();
    }, WALLET_ACTIVITY_RELATIVE_TIME_TICK_MS);
    const stopCatchUp = onVisibleAfterNextPaint(catchUp);
    // Home shown again: its frame first, then the catching up.
    const stopShowCatchUp = missedTick()
      ? afterNextPaint(catchUp, { onlyIfVisible: true })
      : () => undefined;

    return () => {
      window.clearInterval(intervalId);
      stopCatchUp();
      stopShowCatchUp();
    };
  }, []);

  // Another account, not each show of Home's <Activity>: that closed an open
  // Transaction history and emptied the entry until the reload below.
  useEffectOnKeyChange(userAddress ?? '', () => {
    setRecentWalletActivity(null);
    setIsHistoryOpen(false);
    lastWalletActivityBalanceRef.current = null;
  });

  const balanceRef = useRef(balance);
  balanceRef.current = balance;
  // The last load the node answered, and the balance then (refs outlive
  // Home's parked <Activity>).
  const lastWalletActivityLoadRef = useRef<{
    load: typeof loadRecentWalletActivity;
    balance: string;
    at: number;
  } | null>(null);
  const balanceReloadScheduledRef = useRef(false);
  const loadAndRemember = useCallback(() => {
    const load = loadRecentWalletActivity;
    const balanceKey = String(balanceRef.current);
    const startedAt = Date.now();
    lastWalletActivityLoadRef.current = null;
    void load().then((loaded) => {
      if (loaded) {
        lastWalletActivityLoadRef.current = {
          load,
          balance: balanceKey,
          at: startedAt,
        };
      }
    });
  }, [loadRecentWalletActivity]);

  useEffect(() => {
    if (!userAddress || balance == null) {
      return;
    }

    const nextBalanceKey = String(balance);
    if (lastWalletActivityBalanceRef.current == null) {
      lastWalletActivityBalanceRef.current = nextBalanceKey;
      return;
    }

    if (lastWalletActivityBalanceRef.current === nextBalanceKey) {
      return;
    }

    lastWalletActivityBalanceRef.current = nextBalanceKey;
    balanceReloadScheduledRef.current = true;
    const refreshTimer = window.setTimeout(() => {
      balanceReloadScheduledRef.current = false;
      loadAndRemember();
    }, 650);

    return () => {
      balanceReloadScheduledRef.current = false;
      window.clearTimeout(refreshTimer);
    };
  }, [balance, loadAndRemember, userAddress]);

  // Shown again soon after a load, with the same balance (or its own reload
  // just scheduled above), the entry on screen is current.
  useEffect(() => {
    const last = lastWalletActivityLoadRef.current;
    if (
      last &&
      last.load === loadRecentWalletActivity &&
      (last.balance === String(balanceRef.current) ||
        balanceReloadScheduledRef.current) &&
      Date.now() - last.at < WALLET_ACTIVITY_RESHOW_RELOAD_MS
    ) {
      return;
    }
    loadAndRemember();
  }, [loadAndRemember]);

  return (
    <DashboardUtilityPanel
      title={td('wallet_activity', 'Wallet Activity')}
      theme={theme}
      sx={{
        gap: '12px',
        height: '100%',
        minHeight: '182px',
        // A fixed-height card (wide desktop) scrolls its open history; on a
        // phone the card grows with it.
        overflowY: isHistoryOpen ? 'auto' : undefined,
        padding: '14px 16px 16px',
      }}
    >
      <Box
        sx={{
          borderBottom: `1px solid ${theme.palette.border.subtle}`,
          pb: 1.35,
        }}
      />
      <Box
        sx={{
          display: 'grid',
          gap: '8px',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          pt: 0.5,
        }}
      >
        <WalletActionButton
          icon={<SendRoundedIcon sx={{ fontSize: '16px' }} />}
          label={td('send', 'Send')}
          onClick={(event) => {
            const el = event.currentTarget as HTMLElement;
            const rect = el.getBoundingClientRect();
            const rightRailRect = getRightRailRectFromElement(el);
            executeEvent('openPaymentInternal', {
              anchorRect: {
                height: rect.height,
                left: rect.left,
                top: rect.top,
                width: rect.width,
              },
              targetRect: rightRailRect
                ? {
                    height: rightRailRect.height,
                    left: rightRailRect.left,
                    top: rightRailRect.top,
                    width: rightRailRect.width,
                  }
                : null,
            });
          }}
          theme={theme}
        />
        <WalletActionButton
          icon={<SouthWestRoundedIcon sx={{ fontSize: '16px' }} />}
          label={td('receive', 'Receive')}
          onClick={(event) => {
            handleOpenReceiveQort(event.currentTarget as HTMLElement);
          }}
          theme={theme}
        />
        <WalletActionButton
          icon={<ShoppingBagRoundedIcon sx={{ fontSize: '16px' }} />}
          label={td('buy', 'Buy')}
          onClick={() => {
            executeEvent('addTab', {
              data: { service: 'APP', name: 'q-trade' },
            });
            executeEvent('open-apps-mode', {});
          }}
          theme={theme}
        />
      </Box>
      <Box
        sx={{
          borderTop: `1px solid ${theme.palette.border.subtle}`,
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          gap: '5px',
          mt: 0.35,
          minHeight: 0,
          pt: 2.2,
        }}
      >
        <Typography
          sx={{
            color: theme.palette.text.secondary,
            fontSize: '0.64rem',
            fontWeight: 600,
            letterSpacing: '0.08em',
            textAlign: 'left',
            textTransform: 'uppercase',
          }}
        >
          {td('recent_transaction', 'Recent Transaction')}
        </Typography>
        {/* A refresh keeps the last entry on screen: swapping it for the
            loading line changed the card's height under the reader. */}
        {isWalletActivityLoading && !recentWalletActivity ? (
          <Typography
            sx={{
              color: theme.palette.text.secondary,
              fontSize: '0.82rem',
              lineHeight: 1.45,
            }}
          >
            {td('loading_wallet_activity', 'Loading recent wallet activity...')}
          </Typography>
        ) : recentWalletActivity ? (
          [recentWalletActivity].map((activityEntry, index) => (
            <Box
              key={`${activityEntry.timestamp}-${index}`}
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                minWidth: 0,
                '& + &': {
                  borderTop: `1px solid ${alpha(
                    theme.palette.text.primary,
                    0.08
                  )}`,
                  mt: 0.25,
                  pt: 1.2,
                },
              }}
            >
              <Box
                sx={{
                  alignItems: 'baseline',
                  color: theme.palette.text.primary,
                  display: 'flex',
                  gap: '5px',
                  minWidth: 0,
                  textAlign: 'left',
                  width: '100%',
                }}
              >
                <Typography
                  sx={{
                    color: theme.palette.text.primary,
                    fontSize: '0.95rem',
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {formatWalletActivityAmount(
                    activityEntry.amount,
                    activityEntry.direction,
                    i18n.language
                  )}
                </Typography>
                <Typography
                  sx={{
                    color: theme.palette.text.primary,
                    fontSize: '0.83rem',
                    lineHeight: 1.45,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Box
                    component="span"
                    sx={{
                      color: walletActivitySecondaryTextColor,
                    }}
                  >
                    {activityEntry.direction === 'outgoing'
                      ? td('sent_to', 'sent to ')
                      : td('received_from', 'received from ')}
                  </Box>
                  <ButtonBase
                    component="span"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleOpenWalletActivityCounterparty(
                        activityEntry.counterpartyAddress
                      );
                    }}
                    sx={{
                      borderRadius: '6px',
                      color: theme.palette.text.primary,
                      display: 'inline-flex',
                      font: 'inherit',
                      fontWeight: 600,
                      lineHeight: 'inherit',
                      maxWidth: '100%',
                      minWidth: 0,
                      p: 0,
                      textAlign: 'left',
                      verticalAlign: 'baseline',
                      '&:hover': {
                        color: theme.palette.primary.light,
                        textDecoration: 'underline',
                        textUnderlineOffset: '2px',
                      },
                    }}
                  >
                    {activityEntry.counterpartyLabel}
                  </ButtonBase>
                </Typography>
              </Box>
              <Typography
                sx={{
                  color: walletActivitySecondaryTextColor,
                  fontSize: '0.74rem',
                  lineHeight: 1.4,
                  textAlign: 'left',
                }}
              >
                {formatWalletActivityRelativeTime(
                  activityEntry.timestamp,
                  walletActivityRelativeTimeNow,
                  tDashboard
                )}
              </Typography>
            </Box>
          ))
        ) : (
          <Typography
            sx={{
              color: theme.palette.text.secondary,
              fontSize: '0.82rem',
              lineHeight: 1.45,
            }}
          >
            {td('no_wallet_activity', 'No new wallet activity.')}
          </Typography>
        )}
        <Box
          sx={{
            mt: 'auto',
            pt: 1.05,
          }}
        >
          <Typography
            sx={{
              color: walletActivitySecondaryTextColor,
              fontSize: '0.68rem',
              lineHeight: 1.45,
              textAlign: 'left',
            }}
          >
            {td(
              'wallet_activity_window',
              'Latest transaction within the past 7 days'
            )}
          </Typography>
        </Box>
        <WalletActivityHistory
          excludeSignature={recentWalletActivity?.signature}
          onOpenCounterparty={handleOpenWalletActivityCounterparty}
          onToggle={toggleHistory}
          open={isHistoryOpen}
          refreshKey={balance == null ? null : String(balance)}
          resolveLabel={resolveWalletActivityAddressLabel}
          userAddress={userAddress}
        />
      </Box>
    </DashboardUtilityPanel>
  );
};
