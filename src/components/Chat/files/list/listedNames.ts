import { useCallback, useEffect, useMemo, useState } from 'react';
import { getPrimaryNamesForAddresses } from '../../../Group/groupApi';

const MOST_NAMES_AT_ONCE = 100;

/**
 * What the senders are called: by `known`, else by the name their address has
 * at the node, else by a short address. Names of people who left a group are
 * asked for once.
 */
export function useSenderNames(
  addresses: string[],
  known: ReadonlyMap<string, string>
): (address: string) => string {
  const [asked, setAsked] = useState<Record<string, string>>({});
  const missing = useMemo(
    () =>
      addresses
        .filter((address) => !known.get(address) && !(address in asked))
        .slice(0, MOST_NAMES_AT_ONCE)
        .join(','),
    [addresses, asked, known]
  );
  useEffect(() => {
    if (!missing) return undefined;
    let isCurrent = true;
    const wanted = missing.split(',');
    getPrimaryNamesForAddresses(wanted)
      .catch((): Record<string, string> => ({}))
      .then((names) => {
        if (!isCurrent) return;
        setAsked((current) => ({
          ...current,
          ...Object.fromEntries(
            wanted.map((address) => [address, names[address]?.trim() ?? ''])
          ),
        }));
      });
    return () => {
      isCurrent = false;
    };
  }, [missing]);
  return useCallback(
    (address: string) =>
      known.get(address) ||
      asked[address] ||
      `${address.slice(0, 6)}…${address.slice(-4)}`,
    [asked, known]
  );
}

/** What the channels of a group are called, by their number. */
export function useChannelNames(
  groupId: number | null
): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    setNames(new Map());
    if (groupId === null) return undefined;
    let isCurrent = true;
    const read = async () => {
      const channels = await Promise.resolve(
        window.reticulumChat?.getChannels?.(groupId, true)
      ).catch(() => null);
      if (!isCurrent || !Array.isArray(channels)) return;
      setNames(
        new Map(
          channels.map((channel) => [
            String(channel?.channelId ?? ''),
            String(channel?.name || channel?.channelId || ''),
          ])
        )
      );
    };
    void read();
    const stop = window.reticulumChat?.onEvent?.(({ event }: any) => {
      if (
        Number(event?.groupId) === groupId &&
        /^channel_/.test(String(event?.eventType))
      ) {
        void read();
      }
    });
    return () => {
      isCurrent = false;
      stop?.();
    };
  }, [groupId]);
  return names;
}
