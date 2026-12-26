import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import componentSource from './ChatGroup.tsx?raw';

// ChatGroup's own attach functions, lifted out of the component with the TS
// AST (as ChatGroup.e2eSend.test.ts does). On Android a picked file has no
// path until it is copied to one, so nothing may refuse it before that.
const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

/** The value of `const name = ...`. */
const initializerOf = (name: string) => {
  const found: ts.VariableDeclaration[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(found).toHaveLength(1);
  return found[0].initializer as ts.Expression;
};
const evaluate = (node: ts.Node, scope: Record<string, unknown>) =>
  runInNewContext(
    ts.transpileModule(`(${node.getText(source)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText,
    scope
  );

/** The function inside `const name = useCallback(fn, deps)`. */
const lift = (name: string, scope: Record<string, unknown>) =>
  evaluate((initializerOf(name) as ts.CallExpression).arguments[0], scope);

const NOT_READABLE = 'group:dm.file_source_not_streamable';
const pdf = new File(['%PDF'], 'paper.pdf', { type: 'application/pdf' });
const photo = new File(['jpeg'], 'photo.jpg', { type: 'image/jpeg' });

const setup = ({
  choice = null,
  stagedPath = '/staged/file',
}: {
  choice?: Record<string, unknown> | null;
  stagedPath?: string;
} = {}) => {
  const stageReticulumFilePath = vi.fn(async (_file: File) => stagedPath);
  const setPendingReticulumFiles = vi.fn();
  const setReticulumDiscussionFiles = vi.fn();
  const setInfoSnack = vi.fn();
  const setReticulumLargeImageChoice = vi.fn();
  const scope: Record<string, unknown> = {
    Error,
    Number,
    String,
    console,
    URL: { createObjectURL: () => 'blob:preview', revokeObjectURL: vi.fn() },
    // What the phone has for a file that was just picked: no path.
    window: { reticulumResources: { getPathForFile: () => '' } },
    chatImagesToSave: [],
    convertReticulumGifFile: vi.fn(),
    fileToBase64: vi.fn(async () => 'base64'),
    getImageFileDimensions: vi.fn(async () => ({ width: 4, height: 3 })),
    insertImage: vi.fn(),
    isCompressingReticulumGif: false,
    isCompressingReticulumImage: false,
    isDeleteImage: false,
    isPreparingReticulumDiscussionFile: false,
    isReticulumCompressibleImage: () => false,
    isReticulumGifFile: async () => false,
    messageHasImage: () => false,
    onEditMessage: null,
    pendingLibraryGifRef: { current: null },
    pendingReticulumFilesRef: { current: [] },
    reticulumChatEnabled: true,
    reticulumDiscussionFileSequenceRef: { current: 0 },
    reticulumDiscussionFiles: [],
    reticulumGifConversionContextRef: { current: 'channel' },
    reticulumGifConversionSequenceRef: { current: 0 },
    reticulumLargeImageChoice: choice,
    setInfoSnack,
    setIsCompressingReticulumDiscussionGif: vi.fn(),
    setIsCompressingReticulumGif: vi.fn(),
    setIsPreparingReticulumDiscussionFile: vi.fn(),
    setOpenSnack: vi.fn(),
    setPendingReticulumFiles,
    setReticulumDiscussionFiles,
    setReticulumLargeImageChoice,
    stageReticulumFilePath,
    t: (key: string) => key,
  };
  scope.addPendingReticulumFile = lift('addPendingReticulumFile', scope);
  scope.addReticulumDiscussionFile = lift('addReticulumDiscussionFile', scope);
  return {
    insertFiles: lift('insertFiles', scope) as (files: File[]) => Promise<void>,
    insertThreadFiles: lift('insertReticulumDiscussionFiles', scope) as (
      files: File[]
    ) => Promise<void>,
    sendPhotoAsFile: lift(
      'useReticulumImageAsAttachment',
      scope
    ) as () => Promise<void>,
    setInfoSnack,
    setPendingReticulumFiles,
    setReticulumDiscussionFiles,
    setReticulumLargeImageChoice,
    stageReticulumFilePath,
  };
};

beforeEach(() => vi.clearAllMocks());

describe('files picked on a phone in a group', () => {
  it('attaches a PDF in a channel', async () => {
    const chat = setup();
    await chat.insertFiles([pdf]);

    expect(chat.setInfoSnack).not.toHaveBeenCalled();
    expect(chat.stageReticulumFilePath).toHaveBeenCalledWith(pdf);
    expect(chat.setPendingReticulumFiles).toHaveBeenCalledWith([
      expect.objectContaining({
        fileName: 'paper.pdf',
        filePath: '/staged/file',
        isImage: false,
      }),
    ]);
  });

  it('attaches a PDF in a thread', async () => {
    const chat = setup();
    await chat.insertThreadFiles([pdf]);

    expect(chat.setInfoSnack).not.toHaveBeenCalled();
    expect(chat.setReticulumDiscussionFiles).toHaveBeenCalledWith([
      expect.objectContaining({
        fileName: 'paper.pdf',
        filePath: '/staged/file',
        isImage: false,
      }),
    ]);
  });

  it('attaches a photo sent as a file in a thread', async () => {
    const chat = setup({
      choice: { file: photo, filePath: '', target: 'discussion' },
    });
    await chat.sendPhotoAsFile();

    expect(chat.stageReticulumFilePath).toHaveBeenCalledWith(photo);
    expect(chat.setReticulumDiscussionFiles).toHaveBeenCalledWith([
      expect.objectContaining({ filePath: '/staged/file', isImage: false }),
    ]);
    expect(chat.setReticulumLargeImageChoice).toHaveBeenCalledWith(null);
  });

  it('still sends a photo as a photo, without copying it first', async () => {
    const chat = setup();
    await chat.insertFiles([photo]);
    await chat.insertThreadFiles([photo]);

    expect(chat.stageReticulumFilePath).not.toHaveBeenCalled();
    const picture = expect.objectContaining({
      base64: 'base64',
      isImage: true,
    });
    expect(chat.setPendingReticulumFiles).toHaveBeenCalledWith([picture]);
    expect(chat.setReticulumDiscussionFiles).toHaveBeenCalledWith([picture]);
  });

  it('says so, in the reader’s language, when a file cannot be read', async () => {
    const chat = setup({
      choice: { file: photo, filePath: '', target: 'discussion' },
      stagedPath: '',
    });
    await chat.insertFiles([pdf]);
    await chat.insertThreadFiles([pdf]);
    await chat.sendPhotoAsFile();

    expect(chat.setInfoSnack.mock.calls.map(([snack]) => snack)).toEqual(
      Array(3).fill({ type: 'error', message: NOT_READABLE })
    );
    expect(chat.setPendingReticulumFiles).not.toHaveBeenCalled();
    expect(chat.setReticulumDiscussionFiles).not.toHaveBeenCalled();
  });
});

it('names the stored photos and files a message waits with', () => {
  const stored = (scope: Record<string, unknown>) => [
    ...evaluate(initializerOf('storedFiles'), { String, ...scope }),
  ];
  expect(
    stored({
      reticulumAttachments: [{ fileHash: 'pdf' }],
      reticulumImages: [{ fileHash: 'photo' }],
    })
  ).toEqual(['photo', 'pdf']);
  expect(stored({ reticulumAttachments: [], reticulumImages: null })).toEqual(
    []
  );
});
