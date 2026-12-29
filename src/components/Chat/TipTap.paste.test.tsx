import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ComponentProps } from 'react';
import type { Editor } from '@tiptap/core';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';

const native = vi.hoisted(() => ({
  available: false,
  file: null as File | null,
}));
vi.mock('../../utils/nativeClipboardImage', () => ({
  noteClipboardIssue: vi.fn(),
  hasNativeClipboardImages: () => native.available,
  readClipboardImageFile: vi.fn(async () => native.file),
  claimKeyboardImageTarget: () => () => undefined,
  describeClipboardImage: async () => null,
}));

import Tiptap from './TipTap';

const photo = () =>
  new File(
    [
      readFileSync(
        resolve(
          __dirname,
          '../../utils/__fixtures__/media-metadata/phone-exif-gps.jpg'
        )
      ),
    ],
    'IMG_at_home.jpg',
    { type: 'image/jpeg' }
  );

const textOf = (file: Blob) =>
  new Promise<string>((done) => {
    const reader = new FileReader();
    reader.onload = () =>
      done(Buffer.from(reader.result as ArrayBuffer).toString('latin1'));
    reader.readAsArrayBuffer(file);
  });

const setPhone = () => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

const renderComposer = (insertFiles: (files: File[]) => void) =>
  render(
    <Tiptap
      compactChat
      insertFiles={insertFiles}
      isChat
      onEnter={() => undefined}
      placeholder="Message"
      setEditorRef={() => undefined}
    />
  );

const paste = (target: Element, files: File[]) =>
  fireEvent.paste(target, {
    clipboardData: {
      files,
      items: files.map((file) => ({
        kind: 'file',
        type: file.type,
        getAsFile: () => file,
      })),
      types: files.length ? ['Files'] : [],
      getData: () => '',
    },
  });

describe('pasting a picture into the chat composer', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    setPhone();
    native.available = false;
    native.file = null;
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  const expectCleaned = async (insertFiles: ReturnType<typeof vi.fn>) => {
    await waitFor(() => expect(insertFiles).toHaveBeenCalledTimes(1));
    const [[files]] = insertFiles.mock.calls as [[File[]]];
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('pasted-image.jpg');
    const body = await textOf(files[0]);
    expect(body).not.toContain('GPSSECRET');
    expect(body).not.toContain('PrivateModel');
  };

  it('cleans a picture the paste carries before it is attached', async () => {
    const insertFiles = vi.fn();
    const view = renderComposer(insertFiles);
    const editor = await waitFor(() => {
      const node = view.container.querySelector('.tiptap-prosemirror');
      expect(node).not.toBeNull();
      return node as Element;
    });
    paste(editor, [photo()]);
    await expectCleaned(insertFiles);
  });

  it('on Android takes the clipboard’s picture over the WebView’s file', async () => {
    native.available = true;
    native.file = photo();
    const insertFiles = vi.fn();
    const view = renderComposer(insertFiles);
    const editor = await waitFor(() => {
      const node = view.container.querySelector('.tiptap-prosemirror');
      expect(node).not.toBeNull();
      return node as Element;
    });
    // What the WebView hands over can be a file that no longer reads.
    const unreadable = new File([new Uint8Array(16)], 'image.png', {
      type: 'image/png',
    });
    paste(editor, [unreadable]);
    await expectCleaned(insertFiles);
  });

  it('falls back to the WebView’s file when the clipboard has none', async () => {
    native.available = true;
    native.file = null;
    const insertFiles = vi.fn();
    const view = renderComposer(insertFiles);
    const editor = await waitFor(() => {
      const node = view.container.querySelector('.tiptap-prosemirror');
      expect(node).not.toBeNull();
      return node as Element;
    });
    paste(editor, [photo()]);
    await expectCleaned(insertFiles);
  });

  it('reads it from the Android clipboard when the paste comes empty', async () => {
    native.available = true;
    native.file = photo();
    const insertFiles = vi.fn();
    const view = renderComposer(insertFiles);
    const editor = await waitFor(() => {
      const node = view.container.querySelector('.tiptap-prosemirror');
      expect(node).not.toBeNull();
      return node as Element;
    });
    paste(editor, []);
    await expectCleaned(insertFiles);
  });
});

describe('pasting text into the chat composer', () => {
  /** A composer that holds `html`, with the cursor behind its first `before`. */
  const composer = async (html: string, before: string) => {
    let editor: Editor | null = null;
    render(
      <Tiptap
        insertImage={() => undefined}
        isChat
        onEnter={() => undefined}
        placeholder="Message"
        setEditorRef={(value: Editor) => {
          editor = value;
        }}
      />
    );
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => {
      editor.commands.setContent(html);
      let cursor = -1;
      editor.state.doc.descendants((node, pos) => {
        if (cursor < 0 && node.isText && node.text.startsWith(before)) {
          cursor = pos + before.length;
        }
      });
      editor.commands.setTextSelection(cursor);
    });
    return {
      editor,
      paste: (text: string) =>
        fireEvent.paste(editor.view.dom, {
          clipboardData: {
            files: [],
            items: [{ kind: 'string', type: 'text/plain' }],
            types: ['text/plain'],
            getData: (type: string) => (type === 'text/plain' ? text : ''),
          },
        }),
      type: (text: string) =>
        act(() => editor.view.dispatch(editor.state.tr.insertText(text))),
    };
  };

  it('goes on at the cursor', async () => {
    const { editor, paste, type } = await composer('<p>Hi you</p>', 'Hi ');
    paste('there, ');
    expect(editor.getHTML()).toBe('<p>Hi there, you</p>');
    type('all of ');
    expect(editor.getHTML()).toBe('<p>Hi there, all of you</p>');
  });

  it('joins its last line with what stands behind the cursor', async () => {
    const { editor, paste, type } = await composer('<p>ad</p>', 'a');
    paste('b\n1\r\n\r\n2\n\nc');
    expect(editor.getHTML()).toBe('<p>ab<br>1</p><p>2</p><p>cd</p>');
    type('!');
    expect(editor.getHTML()).toBe('<p>ab<br>1</p><p>2</p><p>c!d</p>');
  });

  it('stays in the list entry it was pasted into', async () => {
    const { editor, paste } = await composer(
      '<ul><li><p>one</p></li></ul>',
      'one'
    );
    paste(' and two');
    expect(editor.getHTML()).toBe('<ul><li><p>one and two</p></li></ul>');
  });

  it('goes into a code block as it is, with the cursor behind it', async () => {
    const { editor, paste, type } = await composer(
      '<pre><code>ab</code></pre>',
      'a'
    );
    paste('{\r\n\r\n  1\r}\n');
    expect(editor.getHTML()).toBe('<pre><code>a{\n\n  1\n}\nb</code></pre>');
    type('!');
    expect(editor.getHTML()).toBe('<pre><code>a{\n\n  1\n}\n!b</code></pre>');
  });

  it.each([
    ['a line', '<p>a</p>', '<p>a b</p>', '<p>a b c d</p>'],
    [
      'a code block',
      '<pre><code>a</code></pre>',
      '<pre><code>a b</code></pre>',
      '<pre><code>a b c d</code></pre>',
    ],
  ])('is taken back on its own in %s', async (_where, start, typed, all) => {
    const { editor, paste, type } = await composer(start, 'a');
    type(' b');
    paste(' c');
    type(' d');
    expect(editor.getHTML()).toBe(all);
    const undo = () => act(() => void editor.commands.undo());
    undo();
    expect(editor.getHTML()).toBe(all.replace(' d', ''));
    undo();
    expect(editor.getHTML()).toBe(typed);
  });
});

describe('a mention that is pasted', () => {
  const box = async (props: Partial<ComponentProps<typeof Tiptap>> = {}) => {
    let editor: Editor | null = null;
    render(
      <Tiptap
        enableMentions
        isChat
        membersWithNames={['Alice', 'Bob']}
        onEnter={() => undefined}
        placeholder="Message"
        setEditorRef={(value: Editor) => {
          editor = value;
        }}
        {...props}
      />
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const data = (html: string) => ({
      files: [],
      items: [{ kind: 'string', type: 'text/html' }],
      types: ['text/html'],
      getData: (type: string) => (type === 'text/html' ? html : ''),
    });
    const mentions = () => {
      const found: [string, string][] = [];
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'mention') {
          found.push([node.attrs.id, node.attrs.label]);
        }
      });
      return found;
    };
    return {
      editor,
      mentions,
      paste: (html: string) =>
        fireEvent.paste(editor.view.dom, { clipboardData: data(html) }),
      drop: (html: string) => {
        vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({
          pos: 1,
          inside: 0,
        });
        fireEvent.drop(editor.view.dom, { dataTransfer: data(html) });
      },
    };
  };
  const mention = (id: string, label: string) =>
    `<span data-type="mention" data-id="${id}" data-label="${label}">${label}</span>`;

  it.each(['paste', 'drop'] as const)(
    'stays one only for somebody the list has by this name (%s)',
    async (way) => {
      const chat = await box();
      chat[way](
        `<p>${mention('Bob', 'Bob')}, ${mention('Bob', 'Alice')}, <strong>${mention('Eve', 'Eve')}</strong></p>`
      );
      expect(chat.mentions()).toEqual([['Bob', 'Bob']]);
      expect(chat.editor.getText()).toBe('Bob, Alice, Eve');
      expect(chat.editor.getHTML()).toContain('<strong>Eve</strong>');
    }
  );

  it('is looked for in lists and quotes too', async () => {
    const chat = await box();
    chat.paste(
      `<ul><li><p>${mention('Eve', 'Alice')}</p></li></ul><blockquote><p>${mention('Alice', 'Alice')}</p></blockquote>`
    );
    expect(chat.mentions()).toEqual([['Alice', 'Alice']]);
  });

  it('leaves nothing behind when it has no name', async () => {
    const chat = await box();
    chat.paste(
      '<p>a<span data-type="mention" data-id="" data-label=""></span>b</p>'
    );
    expect(chat.editor.getHTML()).toBe('<p>ab</p>');
  });

  it('knows the people of a list that came later', async () => {
    let editor: Editor | null = null;
    const props = {
      enableMentions: true,
      isChat: true,
      onEnter: () => undefined,
      placeholder: 'Message',
      setEditorRef: (value: Editor) => {
        editor = value;
      },
    };
    const view = render(<Tiptap {...props} membersWithNames={[]} />);
    await waitFor(() => expect(editor).not.toBeNull());
    view.rerender(<Tiptap {...props} membersWithNames={['Bob']} />);
    const html = `<p>${mention('Bob', 'Bob')}</p>`;
    fireEvent.paste(editor.view.dom, {
      clipboardData: {
        files: [],
        items: [{ kind: 'string', type: 'text/html' }],
        types: ['text/html'],
        getData: (type: string) => (type === 'text/html' ? html : ''),
      },
    });
    expect(editor.getHTML()).toContain('data-id="Bob"');
  });

  it('comes back as it was cut from the box', async () => {
    const chat = await box();
    act(
      () =>
        void chat.editor.commands.setContent(
          `<p>Hi ${mention('Bob', 'Bob')} there</p>`
        )
    );
    const before = chat.editor.getHTML();
    act(() => void chat.editor.commands.clearContent());
    chat.paste(before);
    expect(chat.editor.getHTML()).toBe(before);
    expect(chat.mentions()).toEqual([['Bob', 'Bob']]);
  });
});
