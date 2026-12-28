import { beforeEach, describe, expect, it, vi } from 'vitest';

const published: Record<string, unknown>[][] = [];
const timeLimits: (number | undefined)[] = [];

vi.mock('./quitterIdentity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./quitterIdentity')>()),
  buildQuitterPostIdentifier: vi.fn(
    async () => 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-abcdefghijklmno-v1'
  ),
  quitterHashString: vi.fn(async (name: string) => `hash(${name})`),
}));

vi.mock('./quitterPublish', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./quitterPublish')>()),
  publishMultipleResources: vi.fn(
    async (
      resources: Record<string, unknown>[],
      _signal?: AbortSignal,
      timeoutMs?: number
    ) => {
      published.push(resources);
      timeLimits.push(timeoutMs);
      return {};
    }
  ),
}));

import { QDN_PUBLISH_CHUNK_BYTES } from '../../../qdn/publish/publishProgress';
import {
  buildQshareDescription,
  buildTorqAttachmentEmbed,
  guessFileMime,
  needsTorqPostLink,
  normalizeTorqPoll,
  packTorqHashtagKeywords,
  publishTorqPost,
  torqFileRejection,
} from './torqPublish';

const decode = (base64: string) =>
  JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    )
  );

beforeEach(() => {
  published.length = 0;
  timeLimits.length = 0;
});

describe('Torq helpers', () => {
  it('normalizes polls like Torq: trim, drop empty and duplicate choices', () => {
    expect(normalizeTorqPoll([' Yes ', '', 'yes', 'No'])).toEqual({
      options: [
        { id: 'opt_1', text: 'Yes' },
        { id: 'opt_4', text: 'No' },
      ],
    });
    expect(normalizeTorqPoll(['Only one', ''])).toBeNull();
    const anon = normalizeTorqPoll(['A', 'B'], { anonymous: true });
    expect(anon?.anonymous).toBe(true);
    expect(atob(anon!.voteKey!).length).toBe(32);
  });

  it('packs every hashtag that fits the 240-byte description', () => {
    expect(
      packTorqHashtagKeywords(['#Qortal', '#qortal', '#Torq'], ['~@x~'])
    ).toBe('~#qortal~,~#torq~');
    const many = Array.from({ length: 60 }, (_, i) => `#tag${i}`);
    const packed = packTorqHashtagKeywords(many);
    expect(new TextEncoder().encode(packed).length).toBeLessThanOrEqual(240);
  });

  it('keeps the post link inside the 240-char Q-Share description', () => {
    const link = 'qortal://APP/Torq/post/Alice/id';
    const { resource } = buildQshareDescription({
      title: 'song.mp3',
      postText: 'x'.repeat(400),
      postLink: link,
    });
    expect(resource.length).toBeLessThanOrEqual(240);
    expect(resource.endsWith(link)).toBe(true);
  });

  it('adds the Torq link when Quitter cannot show everything (Torq 1.2 rule)', () => {
    const base = {
      hasPoll: false,
      imageCount: 0,
      gifCount: 0,
      attachmentCount: 0,
    };
    expect(needsTorqPostLink(base)).toBe(false);
    expect(needsTorqPostLink({ ...base, imageCount: 4 })).toBe(false);
    expect(needsTorqPostLink({ ...base, imageCount: 5 })).toBe(true);
    expect(needsTorqPostLink({ ...base, hasPoll: true })).toBe(true);
    expect(needsTorqPostLink({ ...base, gifCount: 1 })).toBe(true);
    expect(needsTorqPostLink({ ...base, attachmentCount: 1 })).toBe(true);
  });

  it('rejects GIFs, videos and 2 GB files as attachments', () => {
    expect(
      torqFileRejection(new File(['x'], 'a.gif', { type: 'image/gif' }))
    ).toBeTruthy();
    expect(
      torqFileRejection(new File(['x'], 'a.mp4', { type: 'video/mp4' }))
    ).toBeTruthy();
    expect(
      torqFileRejection(new File(['x'], 'a.pdf', { type: 'application/pdf' }))
    ).toBeNull();
  });
});

describe('audio types', () => {
  it('labels audio with types phones can play (no audio/m4a)', () => {
    const file = (name: string, type = '') => new File(['x'], name, { type });
    expect(guessFileMime(file('voice.m4a'), 'voice.m4a')).toBe('audio/mp4');
    expect(guessFileMime(file('voice.m4a', 'audio/x-m4a'), 'voice.m4a')).toBe(
      'audio/mp4'
    );
    expect(guessFileMime(file('voice.m4a', 'audio/m4a'), 'voice.m4a')).toBe(
      'audio/mp4'
    );
    expect(guessFileMime(file('song.mp3'), 'song.mp3')).toBe('audio/mpeg');
    expect(guessFileMime(file('memo.opus'), 'memo.opus')).toBe('audio/ogg');
    // A generic type from the picker still comes out as audio.
    expect(
      guessFileMime(file('song.flac', 'application/octet-stream'), 'song.flac')
    ).toBe('audio/flac');
    expect(guessFileMime(file('song.mp3', 'audio/mpeg'), 'song.mp3')).toBe(
      'audio/mpeg'
    );
    expect(guessFileMime(file('notes.pdf'), 'notes.pdf')).toBe(
      'application/pdf'
    );
  });
});

describe('publishTorqPost', () => {
  it('publishes audio as a playable FILE attachment with its cover', async () => {
    const audio = new File(['abc'], 'Voice 001.m4a', { type: '' });
    const cover = new File(['jpg'], 'cover.jpg', { type: 'image/jpeg' });
    await publishTorqPost({
      text: 'Listen',
      userName: 'Alice',
      files: [
        {
          file: audio,
          title: 'My song',
          filename: 'my-song.m4a',
          thumbnail: cover,
        },
      ],
    });

    const resources = published[0];
    expect(resources.map((r) => r.service)).toEqual([
      'FILE',
      'IMAGE',
      'DOCUMENT',
      'DOCUMENT',
    ]);
    const [fileResource, coverResource, catalog, postResource] = resources;
    expect(fileResource.filename).toBe('my-song.m4a');
    expect(fileResource.title).toBe('My song');
    expect(coverResource.identifier).toBe(`${fileResource.identifier}_thumb`);
    const post = decode(String(postResource.base64));
    expect(post.attachments[0]).toMatchObject({
      filename: 'my-song.m4a',
      mimeType: 'audio/mp4',
      title: 'My song',
      thumbnail: {
        name: 'Alice',
        service: 'IMAGE',
        identifier: coverResource.identifier,
      },
    });
    expect(decode(String(catalog.base64)).videoImage).toBe(
      `qortal://IMAGE/Alice/${coverResource.identifier}`
    );
    expect(post.text).toContain(
      `thumbIdentifier=${encodeURIComponent(String(coverResource.identifier))}`
    );
  });

  it('publishes Quitter-compatible JSON with Torq extras and compat links', async () => {
    const file = new File(['hello'], 'notes.pdf', { type: 'application/pdf' });
    await publishTorqPost({
      text: 'Vote! #Qortal @Bob',
      richText: '<p>Vote! <b>#Qortal</b> @Bob</p>',
      userName: 'Alice',
      gifs: [{ identifier: 'gif-cat', name: 'Carol', service: 'IMAGE' }],
      poll: normalizeTorqPoll(['Yes', 'No']),
      files: [{ file }],
    });

    const resources = published[0];
    expect(resources.map((r) => r.service)).toEqual([
      'FILE',
      'DOCUMENT',
      'DOCUMENT',
    ]);
    const [fileResource, catalog, postResource] = resources;
    expect(String(fileResource.identifier)).toMatch(
      /^qshare_file_notespdf_[\w-]{6}$/
    );
    expect(fileResource.tag1).toBe('qshare_file_');
    expect(String(catalog.identifier)).toMatch(
      /^qshare_file_notespdf_[\w-]{6}_metadata$/
    );
    expect(postResource.identifier).toBe(
      'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-abcdefghijklmno-v1'
    );
    // Keywords first, then the post's words for Torq's search.
    expect(postResource.description).toBe(
      '~#qortal~,~@hash(Bob)~\nVote! #Qortal @Bob'
    );

    const post = decode(String(postResource.base64));
    const postLink =
      'qortal://APP/Torq/post/Alice/MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-abcdefghijklmno-v1';
    const [lead, pollLink, gifLink, fileLink] = post.text.split('\n\n');
    expect(lead).toBe('Vote! #Qortal @Bob');
    expect(pollLink).toBe(postLink);
    expect(gifLink).toMatch(
      /^qortal:\/\/use-embed\/IMAGE\?name=Carol&identifier=gif-cat&service=IMAGE&mimeType=image%2Fgif&timestamp=\d+$/
    );
    expect(fileLink).toBe(buildTorqAttachmentEmbed(post.attachments[0]));
    expect(post.poll).toEqual({
      options: [
        { id: 'opt_1', text: 'Yes' },
        { id: 'opt_2', text: 'No' },
      ],
    });
    expect(post.gifs[0]).toMatchObject({
      identifier: 'gif-cat',
      libraryGif: true,
      mimeType: 'image/gif',
      name: 'Carol',
      service: 'IMAGE',
    });
    expect(post.attachments[0]).toMatchObject({
      name: 'Alice',
      service: 'FILE',
      identifier: fileResource.identifier,
      filename: 'notes.pdf',
      mimeType: 'application/pdf',
      size: 5,
      source: 'upload',
      shareIdentifier: catalog.identifier,
      shareName: 'Alice',
    });
    expect(post.richText).toBe('<p>Vote! <b>#Qortal</b> @Bob</p>');
    expect(post.name).toBe('Alice');
  });

  it('returns the post it published, for Home to show at once', async () => {
    const result = await publishTorqPost({
      text: 'Hello Torq',
      richText: '<p>Hello <b>Torq</b></p>',
      userName: 'Alice',
    });
    const resources = published[published.length - 1];
    const postResource = resources[resources.length - 1];
    expect(postResource.identifier).toBe(result.postIdentifier);
    expect(result.post).toEqual(decode(String(postResource.base64)));
    expect(result.post).toMatchObject({
      name: 'Alice',
      richText: '<p>Hello <b>Torq</b></p>',
      text: 'Hello Torq',
    });
  });

  it('links GIF-only posts back to Torq, but not plain text posts', async () => {
    await publishTorqPost({
      text: 'Look',
      userName: 'Alice',
      gifs: [{ identifier: 'gif-cat', name: 'Carol', service: 'IMAGE' }],
    });
    await publishTorqPost({ text: 'Just words', userName: 'Alice' });
    const [gifPost, textPost] = published.map((resources) =>
      decode(String(resources[resources.length - 1].base64))
    );
    expect(gifPost.text.split('\n\n')[1]).toMatch(
      /^qortal:\/\/APP\/Torq\/post\/Alice\//
    );
    expect(textPost.text).toBe('Just words');
  });

  it('posts an uploaded video as a Torq card with its full title', async () => {
    const longTitle = `${'A long holiday title '.repeat(5)}`
      .trim()
      .slice(0, 100);
    const frame = 'data:image/webp;base64,AAAA';
    const clip = new File([new Uint8Array(40 * 1024)], 'IMG_0042.MOV', {
      type: 'video/quicktime',
    });
    await publishTorqPost({
      text: 'Our trip',
      userName: 'Alice',
      video: {
        file: clip,
        metadata: {
          title: longTitle,
          category: 17,
          duration: 12,
          videoImage: frame,
          extracts: [frame, frame, frame, frame],
        },
      },
    });

    const resources = published[published.length - 1];
    const [videoResource, metadataResource, postResource] = resources;
    expect(videoResource.service).toBe('VIDEO');
    expect(String(videoResource.identifier).length).toBeLessThanOrEqual(64);
    expect(String(metadataResource.identifier).length).toBeLessThanOrEqual(64);
    // QDN keeps 50 characters of a resource title; the metadata has it all.
    expect(videoResource.title).toBe(longTitle.slice(0, 50));
    expect(metadataResource.title).toBe(longTitle.slice(0, 50));
    expect(String(videoResource.filename)).toMatch(/\.mp4$/);
    const metadata = decode(String(metadataResource.base64));
    expect(metadata.title).toBe(longTitle);
    expect(metadata.videoType).toBe('video/mp4');
    expect(metadata.filename).toMatch(/\.mp4$/);

    const post = decode(String(postResource.base64));
    expect(post.videos).toEqual([
      {
        identifier: metadataResource.identifier,
        service: 'DOCUMENT',
        name: 'Alice',
        mimeType: 'video/mp4',
        source: 'upload',
        display: 'card',
      },
    ]);
    expect(postResource.description).toBe('Our trip');
  });

  it('keeps every description within 240 bytes', async () => {
    const text = `#qortal @Bob ${'Ünïcödé words 日本語のテキスト '.repeat(40)}`;
    await publishTorqPost({ text, userName: 'Alice' });
    const resources = published[published.length - 1];
    const description = String(resources[resources.length - 1].description);
    expect(description.startsWith('~#qortal~,~@hash(Bob)~,~+~')).toBe(true);
    expect(new TextEncoder().encode(description).length).toBeLessThanOrEqual(
      240
    );
  });

  it('waits longer for a post that goes to the node in parts', async () => {
    await publishTorqPost({ text: 'Hi', userName: 'Alice' });
    await publishTorqPost({
      text: 'Hi',
      // As long as a post with several photos.
      richText: 'x'.repeat(QDN_PUBLISH_CHUNK_BYTES),
      userName: 'Alice',
    });
    expect(timeLimits).toEqual([300_000, 1_800_000]);
  });

  it('refuses an empty post', async () => {
    await expect(
      publishTorqPost({ text: '  ', userName: 'Alice' })
    ).rejects.toThrow();
  });
});
