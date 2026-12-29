// @ts-nocheck

import Base58 from '../encryption/Base58';

/** The 25 bytes of an address never take more letters. */
const LONGEST_ADDRESS = 35;

export const validateAddress = (address) => {
  if (address?.length > LONGEST_ADDRESS) return false;
  let isAddress = false;

  try {
    const decodePubKey = Base58.decode(address);

    if (!(decodePubKey instanceof Uint8Array && decodePubKey.length == 25)) {
      isAddress = false;
    } else {
      isAddress = true;
    }
  } catch {
    isAddress = false;
  }

  return isAddress;
};
