import { useAtomValue, useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
  rawWalletAtom,
} from '../atoms/global';
import { executeEvent } from '../utils/events';
import { useBlockedAddresses } from './useBlockUsers';

/**
 * The Block / Unblock entry of a person's menu. Block asks first (the dialog
 * of Group/BlockedUsersModal), Unblock acts at once.
 */
export const useBlockUserToggle = (
  address: string | undefined,
  name: string | undefined,
  handleClose: () => void
) => {
  const { t } = useTranslation(['auth', 'core', 'explorer']);
  const {
    getAllBlockedUsers,
    isUserBlocked,
    removeBlockByName,
    removeBlockFromList,
  } = useBlockedAddresses(true);
  const ownAddress = useAtomValue(rawWalletAtom)?.address0;
  const setInfoSnack = useSetAtom(infoSnackGlobalAtom);
  const setOpenSnack = useSetAtom(openSnackGlobalAtom);

  // Some places know a person by name only.
  const isBlocked = address
    ? isUserBlocked(address)
    : getAllBlockedUsers().names[name ?? ''] === true;

  const toggleBlock = async () => {
    handleClose();
    if (!isBlocked) {
      executeEvent('blockUserFromOutside', { user: address || name, name });
      return;
    }
    const say = (type: 'success' | 'error', message: string) => {
      setInfoSnack({ message, type });
      setOpenSnack(true);
    };
    try {
      // The name shown here comes from the person: with an address, only the
      // name kept with the block goes along.
      await (address
        ? removeBlockFromList(address)
        : removeBlockByName(name ?? ''));
      say(
        'success',
        t('explorer:header.unblocked', { postProcess: 'capitalizeFirstChar' })
      );
    } catch {
      say(
        'error',
        t('auth:message.error.unblock_user', {
          postProcess: 'capitalizeFirstChar',
        })
      );
    }
  };

  return {
    canBlock: Boolean(address || name) && address !== ownAddress,
    isBlocked,
    label: isBlocked
      ? t('core:account_lookup.action_unblock', {
          postProcess: 'capitalizeFirstChar',
        })
      : t('core:account_lookup.action_block', {
          postProcess: 'capitalizeFirstChar',
        }),
    toggleBlock,
  };
};
