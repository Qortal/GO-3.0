import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import componentSource from './ChatGroup.tsx?raw';
import {
  isAdminsOnlyCategory,
  isAdminsOnlyChannel,
  orderByAudience,
  positionAtEnd,
  positionsByAudience,
} from './groupChannelAudience';
import { adminKeyFileExists } from './groupE2eUi';

// Who a group's channels and categories are for, in ChatGroup's own code
// (docs/qchat-encryption.md, "Admins only"): categories only admins see
// sealed for them, and positions numbered per audience in a group that
// encrypts. Lifted out of the component with the TS AST, as
// ChatGroup.e2eSend.test.ts does.
const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

const declarationOf = (name: string) => {
  const found: ts.VariableDeclaration[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(found, name).toHaveLength(1);
  return found[0];
};

const evaluate = (node: ts.Node, scope: Record<string, unknown>) =>
  runInNewContext(
    ts.transpileModule(`(${node.getText(source)})`, {
      compilerOptions: {
        jsx: ts.JsxEmit.React,
        target: ts.ScriptTarget.ES2020,
      },
    }).outputText,
    scope
  );

/** A hook's function (useCallback / useMemo), or a plain initializer's value. */
const lift = (name: string, scope: Record<string, unknown>) => {
  const initializer = declarationOf(name).initializer as ts.Expression;
  if (
    ts.isCallExpression(initializer) &&
    ['useCallback', 'useMemo'].includes(initializer.expression.getText(source))
  ) {
    const fn = evaluate(initializer.arguments[0], scope);
    return initializer.expression.getText(source) === 'useMemo' ? fn() : fn;
  }
  return evaluate(initializer, scope);
};

const DEFAULT_CATEGORY = evaluate(
  declarationOf('DEFAULT_RETICULUM_CATEGORY_METADATA_ID').initializer!,
  {}
) as string;

const CHANNELS = [
  { channelId: 'general', categoryId: '', readMode: 'members', position: 0 },
  {
    channelId: 'ch-a1',
    categoryId: 'cat-adm',
    readMode: 'admins',
    position: 0,
  },
  {
    channelId: 'ch-a2',
    categoryId: 'cat-adm',
    readMode: 'admins',
    position: 1,
  },
  {
    channelId: 'ch-m1',
    categoryId: 'cat-mix',
    readMode: 'members',
    position: 0,
  },
  {
    channelId: 'ch-a3',
    categoryId: 'cat-mix',
    readMode: 'admins',
    position: 1,
  },
];

/** ChatGroup's category audience, by its own code. */
const categoryAudience = (
  adminKey: Record<string, unknown> | null | 'covered' = 'covered',
  channels = CHANNELS
) => {
  const reticulumAdminKeyFileExists = lift('reticulumAdminKeyFileExists', {
    adminKeyFileExists,
    groupKeyState: {
      g: { state: 'covered' },
      a: adminKey === 'covered' ? { state: 'covered', marked: true } : adminKey,
    },
  });
  return lift('reticulumCategoryIsAdminsOnly', {
    DEFAULT_RETICULUM_CATEGORY_METADATA_ID: DEFAULT_CATEGORY,
    isAdminsOnlyCategory,
    reticulumAdminKeyFileExists,
    reticulumAllChannelsForSelectedGroup: channels,
  }) as (categoryId: string) => boolean;
};

describe('categories only admins see', () => {
  it('are those whose channels are all admins only, or that hold none, with an admin key file', () => {
    const adminsOnly = categoryAudience();
    expect(adminsOnly('cat-adm')).toBe(true);
    expect(adminsOnly('cat-empty')).toBe(true);
    expect(adminsOnly('cat-mix')).toBe(false);
    // The built-in default category holds the built-in channels.
    expect(adminsOnly(DEFAULT_CATEGORY)).toBe(false);
    expect(adminsOnly('')).toBe(false);
  });

  it("are none without an admin key file (or while it isn't known)", () => {
    for (const adminKey of [
      { state: 'no_key', marked: true },
      { state: 'error', errorReason: 'no_file', marked: true },
      { state: 'loading', marked: null },
      // Not loaded (an account that isn't an admin there).
      null,
    ]) {
      const adminsOnly = categoryAudience(adminKey);
      expect(adminsOnly('cat-adm')).toBe(false);
      expect(adminsOnly('cat-empty')).toBe(false);
    }
  });

  /** ChatGroup's settings publish, with its own category rule. */
  const settingsPublish = () => {
    const publishReticulumGroupChatEvent = vi.fn(async () => ({
      event: { eventId: 'sent-1' },
    }));
    const publish = lift('publishReticulumChannelMetadata', {
      DEFAULT_RETICULUM_CHANNEL_ID: 'general',
      isReticulumChannelAdmin: true,
      JSON,
      publishReticulumGroupChatEvent,
      refreshReticulumChannels: vi.fn(async () => true),
      reticulumCategoryIsAdminsOnly: categoryAudience(),
      reticulumChatEnabled: true,
      setInfoSnack: vi.fn(),
      setOpenSnack: vi.fn(),
      t: (key: string) => key,
      window: {
        reticulumChat: { applyChannelMetadata: vi.fn(async () => ({})) },
      },
    });
    const marks = () =>
      publishReticulumGroupChatEvent.mock.calls.map(
        (call) => (call as any)[0].categoryAdminsOnly
      );
    return { publish, publishReticulumGroupChatEvent, marks };
  };

  it("seal a category's settings for its audience", async () => {
    const made = settingsPublish();
    await made.publish('category_update', { categoryId: 'cat-adm', name: 'A' });
    await made.publish('category_create', { categoryId: 'cat-new', name: 'N' });
    await made.publish('category_delete', { categoryId: 'cat-adm' });
    await made.publish('category_update', { categoryId: 'cat-mix', name: 'M' });
    await made.publish('category_update', {
      categoryId: DEFAULT_CATEGORY,
      name: 'D',
    });
    expect(made.marks()).toEqual([true, true, true, false, false]);
  });

  it('take the audience the caller names, and channel events never carry it', async () => {
    const made = settingsPublish();
    await made.publish(
      'category_update',
      { categoryId: 'cat-adm', name: 'A' },
      { categoryAdminsOnly: false }
    );
    await made.publish('channel_update', {
      channelId: 'ch-a1',
      categoryId: 'cat-adm',
      readMode: 'admins',
    });
    expect(made.marks()).toEqual([false, undefined]);
    expect(
      Object.keys((made.publishReticulumGroupChatEvent.mock.calls[1] as any)[0])
    ).not.toContain('categoryAdminsOnly');
  });
});

describe('positions per audience', () => {
  const byCategory = (channels = CHANNELS) =>
    lift('reticulumChannelsByCategory', {
      isAdminsOnlyChannel,
      Map,
      orderByAudience,
      reticulumCategoriesForSelectedGroup: [
        { categoryId: 'cat-adm' },
        { categoryId: 'cat-mix' },
      ],
      reticulumChannelsForSelectedGroup: channels,
      Set,
    }) as Map<string, Array<{ channelId: string }>>;

  it('shows admins each category with both audiences put back together', () => {
    const channels = [
      {
        channelId: 'm0',
        categoryId: 'cat-mix',
        readMode: 'members',
        position: 0,
        name: 'm0',
      },
      {
        channelId: 'A',
        categoryId: 'cat-mix',
        readMode: 'admins',
        position: 1,
        // A name that by position then name alone would come after m1.
        name: 'zeta',
      },
      {
        channelId: 'm1',
        categoryId: 'cat-mix',
        readMode: 'members',
        position: 1,
        name: 'm1',
      },
      {
        channelId: 'm2',
        categoryId: 'cat-mix',
        readMode: 'members',
        position: 2,
        name: 'm2',
      },
    ];
    expect(
      byCategory([...channels].reverse())
        .get('cat-mix')
        ?.map((channel) => channel.channelId)
    ).toEqual(['m0', 'A', 'm1', 'm2']);
  });

  /** ChatGroup's order persistence, by its own code. */
  const persistence = (perAudience: boolean) => {
    const publishReticulumChannelMetadata = vi.fn(async () => undefined);
    const reticulumCategoryIsAdminsOnly = categoryAudience();
    const persistReticulumChannelOrder = lift('persistReticulumChannelOrder', {
      isAdminsOnlyChannel,
      positionsByAudience,
      publishReticulumChannelMetadata,
      reticulumPositionsPerAudience: perAudience,
    });
    const persistReticulumCategoryOrder = lift(
      'persistReticulumCategoryOrder',
      {
        positionsByAudience,
        publishReticulumChannelMetadata,
        reticulumCategoryIsAdminsOnly,
        reticulumPositionsPerAudience: perAudience,
      }
    );
    return {
      publishReticulumChannelMetadata,
      persistReticulumChannelOrder,
      persistReticulumCategoryOrder,
      reticulumCategoryIsAdminsOnly,
      calls: () =>
        publishReticulumChannelMetadata.mock.calls.map((call: any[]) => [
          call[1].channelId ?? call[1].categoryId,
          call[1].position,
          call[2]?.categoryAdminsOnly,
        ]),
    };
  };

  it("numbers members' channels among themselves when admins reorder, in a group that encrypts", async () => {
    const made = persistence(true);
    await made.persistReticulumChannelOrder(
      [
        { channelId: 'A', categoryId: 'c', readMode: 'admins', position: 0 },
        { channelId: 'm0', categoryId: 'c', readMode: 'members', position: 1 },
        { channelId: 'm1', categoryId: 'c', readMode: 'members', position: 2 },
      ],
      'c'
    );
    expect(made.calls()).toEqual([
      ['m0', 0, undefined],
      ['m1', 1, undefined],
    ]);
  });

  it('numbers every channel by its place in a group that does not encrypt, as before', async () => {
    const made = persistence(false);
    await made.persistReticulumChannelOrder(
      [
        { channelId: 'A', categoryId: 'c', readMode: 'admins', position: 0 },
        { channelId: 'm0', categoryId: 'c', readMode: 'members', position: 1 },
      ],
      'c'
    );
    expect(made.calls()).toEqual([]);
  });

  it("numbers members' categories among themselves, each sealed for its audience", async () => {
    const made = persistence(true);
    await made.persistReticulumCategoryOrder([
      { categoryId: 'cat-adm', name: 'Adm', position: 0 },
      { categoryId: 'cat-mix', name: 'Mix', position: 1 },
    ]);
    expect(made.calls()).toEqual([['cat-mix', 0, false]]);
  });

  it('opens a category only admins saw to members before a members channel goes in', async () => {
    const made = persistence(true);
    const categories = [
      { categoryId: 'cat-adm', name: 'Adm', position: 0 },
      { categoryId: 'cat-mix', name: 'Mix', position: 0 },
    ];
    const open = lift('openReticulumCategoryToMembers', {
      persistReticulumCategoryOrder: made.persistReticulumCategoryOrder,
      reticulumCategoriesForSelectedGroup: categories,
      reticulumCategoryIsAdminsOnly: made.reticulumCategoryIsAdminsOnly,
      reticulumPositionsPerAudience: true,
    });
    await open('cat-adm');
    // Sealed anew for members, first among members' categories; the one
    // after it moves down.
    expect(made.calls()).toEqual([
      ['cat-adm', 0, false],
      ['cat-mix', 1, false],
    ]);
    made.publishReticulumChannelMetadata.mockClear();
    await open('cat-mix');
    expect(made.calls()).toEqual([]);
  });

  it('leaves categories alone in a group that does not encrypt', async () => {
    const made = persistence(false);
    const open = lift('openReticulumCategoryToMembers', {
      persistReticulumCategoryOrder: made.persistReticulumCategoryOrder,
      reticulumCategoriesForSelectedGroup: [],
      reticulumCategoryIsAdminsOnly: made.reticulumCategoryIsAdminsOnly,
      reticulumPositionsPerAudience: false,
    });
    await open('cat-adm');
    expect(made.publishReticulumChannelMetadata).not.toHaveBeenCalled();
  });

  /** ChatGroup's "create channel", by its own code. */
  const create = async ({
    readMode,
    categoryId,
    perAudience = true,
  }: {
    readMode: 'members' | 'admins';
    categoryId: string;
    perAudience?: boolean;
  }) => {
    const published: Array<[string, Record<string, unknown>]> = [];
    const opened: string[] = [];
    const channels = byCategory();
    const createChannel = lift('createReticulumChannel', {
      closeCreateReticulumChannelDialog: vi.fn(),
      crypto: { randomUUID: () => 'new' },
      Date,
      DEFAULT_RETICULUM_CHANNEL_ID: 'general',
      isAdminsOnlyChannel,
      isCreatingReticulumChannel: false,
      newReticulumChannelAccessMode: readMode,
      newReticulumChannelCategoryId: categoryId,
      newReticulumChannelExpiryDurationMs: 0,
      newReticulumChannelName: 'New',
      normalizeReticulumDisplayName: (value: string) => value.trim(),
      openReticulumCategoryToMembers: vi.fn(async (id: string) => {
        opened.push(id);
      }),
      positionAtEnd,
      publishReticulumChannelMetadata: vi.fn(
        async (eventType: string, payload: Record<string, unknown>) => {
          published.push([eventType, payload]);
        }
      ),
      RETICULUM_CHANNEL_READ_MODE_ADMINS: 'admins',
      reticulumAdminChannelNeedsAdminKey: false,
      reticulumCategoriesForSelectedGroup: [
        { categoryId: 'cat-adm' },
        { categoryId: 'cat-mix' },
      ],
      reticulumChannelModesFromAccess: (mode: string) => ({
        readMode: mode,
        writeMode: mode,
      }),
      reticulumChannelsByCategory: channels,
      reticulumChannelsForSelectedGroup: CHANNELS,
      reticulumDisplayNameKey: (value: unknown) =>
        String(value ?? '').toLowerCase(),
      reticulumPositionsPerAudience: perAudience,
      setIsCreatingReticulumChannel: vi.fn(),
      setNewReticulumChannelError: vi.fn(),
      setSelectedReticulumChannelId: vi.fn(),
      t: (key: string) => key,
      uid: { rnd: () => 'rnd' },
    });
    await createChannel();
    return { published, opened };
  };

  it("puts a new members channel at the end of members' channels, after opening its category", async () => {
    const made = await create({ readMode: 'members', categoryId: 'cat-mix' });
    expect(made.opened).toEqual(['cat-mix']);
    expect(made.published).toEqual([
      ['channel_create', expect.objectContaining({ position: 1 })],
    ]);
  });

  it("puts a new admins-only channel at the end of the admins' list, and opens nothing", async () => {
    const made = await create({ readMode: 'admins', categoryId: 'cat-mix' });
    expect(made.opened).toEqual([]);
    expect(made.published).toEqual([
      ['channel_create', expect.objectContaining({ position: 2 })],
    ]);
  });

  it('numbers a new channel by its place in a group that does not encrypt', async () => {
    const made = await create({
      readMode: 'members',
      categoryId: 'cat-mix',
      perAudience: false,
    });
    expect(made.published).toEqual([
      ['channel_create', expect.objectContaining({ position: 2 })],
    ]);
  });

  /** ChatGroup's "create category", by its own code. */
  const createCategory = async (
    adminKeyFileExists: boolean,
    perAudience = true
  ) => {
    const published: Array<[string, Record<string, unknown>]> = [];
    const save = lift('saveReticulumCategory', {
      closeReticulumCategoryDialog: vi.fn(),
      crypto: { randomUUID: () => 'new' },
      Date,
      DEFAULT_RETICULUM_CATEGORY_METADATA_ID: DEFAULT_CATEGORY,
      editingReticulumCategory: null,
      normalizeReticulumDisplayName: (value: string) => value,
      positionAtEnd,
      publishReticulumChannelMetadata: vi.fn(
        async (eventType: string, payload: Record<string, unknown>) => {
          published.push([eventType, payload]);
        }
      ),
      reticulumAdminKeyFileExists: adminKeyFileExists,
      reticulumCategoriesForSelectedGroup: [
        { categoryId: 'cat-m0', name: 'M0', position: 0 },
        { categoryId: 'cat-adm', name: 'Adm', position: 1 },
        { categoryId: 'cat-m1', name: 'M1', position: 1 },
      ],
      reticulumCategoryDialogMode: 'create',
      reticulumCategoryIsAdminsOnly: (id: string) => id === 'cat-adm',
      reticulumCategoryName: 'New',
      reticulumDefaultCategoryMetadata: null,
      reticulumDefaultCategoryUi: { categoryId: DEFAULT_CATEGORY, name: '' },
      reticulumDisplayNameKey: (value: unknown) => String(value),
      reticulumPositionsPerAudience: perAudience,
      setReticulumCategoryError: vi.fn(),
      t: (key: string) => key,
      uid: { rnd: () => 'rnd' },
    });
    await save();
    return published;
  };

  it("puts a new category at the end of the admins' list while only admins see it, else of members'", async () => {
    expect(await createCategory(true)).toEqual([
      ['category_create', expect.objectContaining({ position: 3 })],
    ]);
    expect(await createCategory(false)).toEqual([
      ['category_create', expect.objectContaining({ position: 2 })],
    ]);
    expect(await createCategory(false, false)).toEqual([
      ['category_create', expect.objectContaining({ position: 3 })],
    ]);
  });

  it('numbers per audience only where the group encrypts', () => {
    const perAudience = (groupE2eEncrypts: boolean | null) =>
      lift('reticulumPositionsPerAudience', { groupE2eEncrypts });
    expect(perAudience(true)).toBe(true);
    expect(perAudience(false)).toBe(false);
    expect(perAudience(null)).toBe(false);
  });
});

describe('what admins do with channels and categories', () => {
  it('shows admins the categories of both audiences put back together, members theirs as the engine lists them', () => {
    const categories = [
      { categoryId: 'cat-m1', name: 'M1', position: 1 },
      { categoryId: 'cat-adm', name: 'Adm', position: 1 },
      { categoryId: 'cat-m0', name: 'M0', position: 0 },
      { categoryId: DEFAULT_CATEGORY, name: 'Default', position: 0 },
    ];
    const ordered = (admin: boolean) =>
      lift('reticulumRegularCategoriesForSelectedGroup', {
        DEFAULT_RETICULUM_CATEGORY_METADATA_ID: DEFAULT_CATEGORY,
        isReticulumChannelAdmin: admin,
        orderByAudience,
        reticulumAllCategoriesForSelectedGroup: categories,
        reticulumCategoryIsAdminsOnly: (id: string) => id === 'cat-adm',
      }).map((category: { categoryId: string }) => category.categoryId);
    expect(ordered(true)).toEqual(['cat-m0', 'cat-adm', 'cat-m1']);
    expect(ordered(false)).toEqual(['cat-m1', 'cat-adm', 'cat-m0']);
  });

  /** ChatGroup's channel settings save, by its own code. */
  const saveSettings = async (
    editing: Record<string, unknown>,
    accessMode: string
  ) => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const order: string[] = [];
    const publishReticulumChannelMetadata = vi.fn(
      async (eventType: string, payload: Record<string, unknown>) => {
        calls.push([eventType, payload]);
        order.push(`${eventType}:${payload.channelId ?? payload.categoryId}`);
      }
    );
    const persistReticulumChannelOrder = lift('persistReticulumChannelOrder', {
      isAdminsOnlyChannel,
      positionsByAudience,
      publishReticulumChannelMetadata,
      reticulumPositionsPerAudience: true,
    });
    // As admins see it: B, m0, A, m1 (B and A by their place in the list).
    const inCategory = [
      {
        channelId: 'B',
        categoryId: 'cat-x',
        readMode: 'admins',
        position: 0,
        name: 'B',
      },
      {
        channelId: 'm0',
        categoryId: 'cat-x',
        readMode: 'members',
        position: 0,
        name: 'm0',
      },
      {
        channelId: 'A',
        categoryId: 'cat-x',
        readMode: 'admins',
        position: 2,
        name: 'A',
      },
      {
        channelId: 'm1',
        categoryId: 'cat-x',
        readMode: 'members',
        position: 1,
        name: 'm1',
      },
    ];
    const save = lift('saveReticulumChannelSettings', {
      closeReticulumChannelSettings: vi.fn(),
      editingReticulumChannel: editing,
      isAdminsOnlyChannel,
      isReticulumSystemChannelId: (id: string) => id === 'general',
      normalizeReticulumDisplayName: (value: string) => value,
      openReticulumCategoryToMembers: vi.fn(async (id: string) => {
        order.push(`open:${id}`);
      }),
      persistReticulumChannelOrder,
      positionsByAudience,
      publishReticulumChannelMetadata,
      RETICULUM_CHANNEL_ACCESS_REGULAR: 'members',
      RETICULUM_CHANNEL_READ_MODE_ADMINS: 'admins',
      reticulumAdminChannelNeedsAdminKey: false,
      reticulumChannelAccessMode: accessMode,
      reticulumChannelExpiryDurationMs: 0,
      reticulumChannelModesFromAccess: (mode: string) => ({
        readMode: mode,
        writeMode: mode,
      }),
      reticulumChannelName: String(editing.name),
      reticulumChannelsByCategory: new Map([['cat-x', inCategory]]),
      reticulumChannelsForSelectedGroup: inCategory,
      reticulumDisplayNameKey: (value: unknown) => String(value),
      reticulumPositionsPerAudience: true,
      setReticulumChannelError: vi.fn(),
      t: (key: string) => key,
    });
    await save();
    return { calls, order };
  };

  it("numbers an admins-only channel opened to members among members' channels, its category opened first", async () => {
    const { calls, order } = await saveSettings(
      {
        channelId: 'A',
        categoryId: 'cat-x',
        readMode: 'admins',
        position: 2,
        name: 'A',
      },
      'members'
    );
    expect(order).toEqual([
      'open:cat-x',
      'channel_update:A',
      'channel_reorder:m1',
    ]);
    expect(calls[0][1]).toMatchObject({ readMode: 'members', position: 1 });
    expect(calls[1][1]).toMatchObject({ channelId: 'm1', position: 2 });
  });

  it('keeps the position of a channel whose readers stay the same', async () => {
    const { calls, order } = await saveSettings(
      {
        channelId: 'm0',
        categoryId: 'cat-x',
        readMode: 'members',
        position: 0,
        name: 'renamed',
      },
      'members'
    );
    expect(order).toEqual(['channel_update:m0']);
    expect(calls[0][1]).toMatchObject({ position: 0 });
  });

  /** ChatGroup's drop of a dragged channel, by its own code. */
  const drop = async (channelId: string, targetCategoryId: string) => {
    const order: string[] = [];
    const channels = [
      {
        channelId: 'ch-m',
        categoryId: 'cat-mix',
        readMode: 'members',
        position: 0,
        name: 'm',
      },
      {
        channelId: 'ch-a',
        categoryId: 'cat-mix',
        readMode: 'admins',
        position: 1,
        name: 'a',
      },
      {
        channelId: 'ch-x',
        categoryId: 'cat-adm',
        readMode: 'admins',
        position: 0,
        name: 'x',
      },
    ];
    const handle = lift('handleReticulumChannelDragEnd', {
      isAdminsOnlyChannel,
      isReticulumChannelAdmin: true,
      moveReticulumItemByInsertion: vi.fn(),
      openReticulumCategoryToMembers: vi.fn(async (id: string) => {
        order.push(`open:${id}`);
      }),
      parseReticulumCategoryDropId: (id: string) =>
        id.startsWith('drop:') ? id.slice(5) : '',
      parseReticulumChannelDragId: (id: string) =>
        id.startsWith('ch-') ? id : '',
      persistReticulumChannelOrder: vi.fn(
        async (_list: unknown, id: string) => {
          order.push(`persist:${id}`);
        }
      ),
      refreshReticulumChannels: vi.fn(async () => true),
      reticulumCategoriesForSelectedGroup: [
        { categoryId: 'cat-mix' },
        { categoryId: 'cat-adm' },
      ],
      reticulumChannelsByCategory: new Map([
        ['', []],
        ['cat-mix', channels.slice(0, 2)],
        ['cat-adm', channels.slice(2)],
      ]),
      reticulumChannelsForSelectedGroup: channels,
      reticulumDragInsertionPosition: () => 'after',
      Set,
      Math,
    });
    await handle({
      active: { id: channelId },
      over: { id: `drop:${targetCategoryId}` },
    });
    return order;
  };

  it('opens a category only admins saw before a members channel is dropped into it', async () => {
    expect(await drop('ch-m', 'cat-adm')).toEqual([
      'open:cat-adm',
      'persist:cat-mix',
      'persist:cat-adm',
    ]);
  });

  it('opens nothing when an admins-only channel is dropped there', async () => {
    expect(await drop('ch-a', 'cat-adm')).toEqual([
      'persist:cat-mix',
      'persist:cat-adm',
    ]);
  });
});
