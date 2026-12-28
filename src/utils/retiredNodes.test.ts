import { describe, expect, it } from 'vitest';
import {
  API_ENDPOINTS,
  HTTPS_EXT_NODE_QORTAL_LINK,
  HTTPS_LOCALHOST_12391,
  HTTP_LOCALHOST_12391,
} from '../constants/constants';
import { isRetiredNodeUrl, retiredNodeHost } from './retiredNodes';

describe('retiredNodeHost', () => {
  it.each([
    ['https://qortalnodes.live', 'qortalnodes.live'],
    ['https://apinode.qortalnodes.live', 'apinode.qortalnodes.live'],
    ['http://apinode1.qortalnodes.live/', 'apinode1.qortalnodes.live'],
    ['https://apinode2.qortalnodes.live:12391', 'apinode2.qortalnodes.live'],
    ['HTTPS://ApiNode3.QortalNodes.Live/admin', 'apinode3.qortalnodes.live'],
    ['apinode4.qortalnodes.live', 'apinode4.qortalnodes.live'],
    ['apinode4.qortalnodes.live:443', 'apinode4.qortalnodes.live'],
    ['  https://apinode.qortalnodes.live.  ', 'apinode.qortalnodes.live'],
  ])('names the host of %s', (url, host) => {
    expect(retiredNodeHost(url)).toBe(host);
    expect(isRetiredNodeUrl(url)).toBe(true);
  });

  it.each([
    'https://ext-node.qortal.link',
    'https://api.qortal.org',
    // No DNS record today, but the domain is still Qortal's.
    'https://api2.qortal.org',
    'https://notqortalnodes.live',
    'https://qortalnodes.live.example.com',
    'https://example.com/qortalnodes.live',
    'https://example.com/?node=https://apinode.qortalnodes.live',
    'https://apinode.qortalnodes.live@example.com',
    'http://192.168.1.5:12391',
    'http://127.0.0.1:12391',
    'https://[::1]:12391',
    'not an address',
    '',
    '   ',
    null,
    undefined,
    42,
    { url: 'https://apinode.qortalnodes.live' },
  ])('leaves %s alone', (url) => {
    expect(retiredNodeHost(url)).toBeNull();
    expect(isRetiredNodeUrl(url)).toBe(false);
  });
});

describe('the node addresses GO ships', () => {
  it.each([
    ...API_ENDPOINTS,
    HTTPS_EXT_NODE_QORTAL_LINK,
    HTTP_LOCALHOST_12391,
    HTTPS_LOCALHOST_12391,
  ])('%s is not on a retired domain', (url) => {
    expect(isRetiredNodeUrl(url)).toBe(false);
  });
});
