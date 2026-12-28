import { describe, expect, it } from 'vitest';
import { gatewayHttpsToQortalLink } from './paymentLink';
import { webLinkOf } from './webGatewayLink';

describe('webLinkOf', () => {
  it.each([
    ['qortal://APP/Q-Tube', 'https://qortal.name/APP/Q-Tube'],
    ['qortal://APP/Torq/', 'https://qortal.name/APP/Torq'],
    [
      'qortal://APP/Q-Tube/channel/crowetic',
      'https://qortal.name/APP/Q-Tube/channel/crowetic',
    ],
    ['qortal://website/REON?foo=1', 'https://qortal.name/WEBSITE/REON?foo=1'],
    ['qortal://APP/Q-Blog#/post/1', 'https://qortal.name/APP/Q-Blog#/post/1'],
    [
      'qortal://WEBSITE/My%20Site/a page',
      'https://qortal.name/WEBSITE/My%20Site/a%20page',
    ],
    // The identifier is a part of the address there.
    [
      'qortal://WEBSITE/REON/docs?identifier=v2&q=1',
      'https://qortal.name/WEBSITE/REON/v2/docs?q=1',
    ],
  ])('turns %s into %s', (link, web) => {
    expect(webLinkOf(link)).toBe(web);
  });

  it.each([
    '',
    null,
    'qortal://DOCUMENT_PRIVATE/Alice/x',
    'qortal://DOCUMENT/Alice',
    'qortal://use-group/action-join/groupid-1',
    'qortal://use-app-page/APP/Q-Tube',
    'https://example.com/',
    // Would leave the app's own address.
    'qortal://APP/Q-Tube/../../render/APP/Evil',
  ])('has none for %s', (link) => {
    expect(webLinkOf(link)).toBeNull();
  });

  it('opens back in GO', () => {
    for (const link of [
      'qortal://APP/Q-Tube/channel/crowetic',
      'qortal://WEBSITE/REON?foo=1',
      'qortal://APP/Q-Blog#/post/1',
    ]) {
      expect(gatewayHttpsToQortalLink(webLinkOf(link)!)).toBe(link);
    }
  });
});
