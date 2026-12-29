import { describe, expect, it } from 'vitest';
import {
  filePreviewAddress,
  LONGEST_FILE_PREVIEW,
} from './reticulum-chat-file-preview';

/** A picture of 32 x 18 pixels, and its data without the file's frame. */
const WEBP =
  'UklGRlIBAABXRUJQVlA4IEYBAAAQCgCdASogABIAPu1qrlCppaQiqAqpMB2JbACdMoR1d6' +
  'bxnemve7aESBdE3577YN+yz5f+c9Mz6AH+H9jP0AP0562v9lf0zsj4CzB4fnU1VlwPDe/F' +
  'hq8IQAD+9HZyAt44VWbp5jjw+5ll0q6DYMsJ2AS3bWqaGatoeXA5TlwJTNIgZ3eLbMGeR9' +
  'bqAKtcZQfwb7pkt+D3/wOqK+uYQO7bi5lNKZ8f8V+qNJ79q7CQgazc9Cgm66tbEFnAHurI' +
  'Vlt+zeOrkfcHHH+//g57Hd3lsSQJf5DoY3xFP0PEWE+Ff8OjJOS5Jr/V3KlX5P/+ev/+J8' +
  'm2OxruOBffb29m8m6y3/Rp+TdZcJL/dzzy5ZtG0Hcb35k/5u6X9AZs5on19P+5XzBsdw3o' +
  'vIh5N7j3Dei8iHk3pq2Mu2TKdfAmaxWxCnXwCAAAAA==';
const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'));
const picture = bytes(WEBP);
const preview = Buffer.from(
  picture.slice(20, 20 + new DataView(picture.buffer).getUint32(16, true))
).toString('base64');

describe('the tiny picture in a message', () => {
  it('comes as bare picture data and is shown as the same picture', () => {
    expect(preview.length).toBeLessThan(WEBP.length);
    expect(filePreviewAddress({ preview })).toBe(
      `data:image/webp;base64,${WEBP}`
    );
  });

  it('is not drawn when it is something else', () => {
    const larger = bytes(preview);
    larger[6] = 65;
    larger[7] = 0;
    for (const other of [
      undefined,
      42,
      '',
      'not base64!!!!!!!!!!',
      WEBP,
      `${preview}\n`,
      `${preview}${'A'.repeat(LONGEST_FILE_PREVIEW)}`,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString(
        'base64'
      ),
      Buffer.from(larger).toString('base64'),
    ]) {
      expect(filePreviewAddress({ preview: other })).toBeNull();
    }
    expect(filePreviewAddress(null)).toBeNull();
    expect(filePreviewAddress([])).toBeNull();
  });
});
