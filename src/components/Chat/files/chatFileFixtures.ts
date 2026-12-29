/** A real picture of 32 x 18 pixels, for tests. */
export const TINY_WEBP =
  'UklGRlIBAABXRUJQVlA4IEYBAAAQCgCdASogABIAPu1qrlCppaQiqAqpMB2JbACdMoR1d6' +
  'bxnemve7aESBdE3577YN+yz5f+c9Mz6AH+H9jP0AP0562v9lf0zsj4CzB4fnU1VlwPDe/F' +
  'hq8IQAD+9HZyAt44VWbp5jjw+5ll0q6DYMsJ2AS3bWqaGatoeXA5TlwJTNIgZ3eLbMGeR9' +
  'bqAKtcZQfwb7pkt+D3/wOqK+uYQO7bi5lNKZ8f8V+qNJ79q7CQgazc9Cgm66tbEFnAHurI' +
  'Vlt+zeOrkfcHHH+//g57Hd3lsSQJf5DoY3xFP0PEWE+Ff8OjJOS5Jr/V3KlX5P/+ev/+J8' +
  'm2OxruOBffb29m8m6y3/Rp+TdZcJL/dzzy5ZtG0Hcb35k/5u6X9AZs5on19P+5XzBsdw3o' +
  'vIh5N7j3Dei8iHk3pq2Mu2TKdfAmaxWxCnXwCAAAAA==';

/** The data of that picture without the file's frame, as it is sent. */
export const TINY_PREVIEW = btoa(atob(TINY_WEBP).slice(20, 346));

export const hashOf = (letter: string) => letter.repeat(64);

/** A file's entry as it stands in a message of group 7. */
export const chatFileEntry = (
  letter: string,
  { metadata = {}, ...more }: Record<string, any> = {}
) => ({
  createdAt: 1,
  encrypted: false,
  fileHash: hashOf(letter),
  fileName: `${letter}.bin`,
  metadata: { groupId: 7, ...metadata },
  mimeType: 'application/octet-stream',
  namespace: 'reticulum-group-resource',
  ownerId: '7:Qauthor',
  reticulumResource: true,
  sizeBytes: 2_000,
  ...more,
});

export const smallEntry = (letter: string) => ({
  fileHash: hashOf(letter),
  height: 360,
  sizeBytes: 40_000,
  width: 640,
});

export const chatFileMessage = (
  signature: string,
  more: Record<string, any> = {}
) => ({
  groupId: 7,
  reticulumChat: true,
  sender: 'Qauthor',
  senderName: 'Author',
  signature,
  timestamp: 1_700_000_000_000,
  ...more,
});
