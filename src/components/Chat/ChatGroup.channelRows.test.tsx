import { DndContext, useDndContext } from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { ThemeProvider } from '@mui/material/styles';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useMemo, useState } from 'react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import i18n from '../../i18n/i18n';
import { lightTheme } from '../../styles/theme-light';

// Row bodies counted through a call each makes once per render: a channel
// row formats its auto-delete time (each test channel has its own), a
// category header reads its metrics.
const { rowRenders, headerRenders } = vi.hoisted(() => ({
  rowRenders: [] as number[],
  headerRenders: { count: 0 },
}));
vi.mock('./reticulumDurationLabel', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./reticulumDurationLabel')>();
  return {
    ...actual,
    formatReticulumDurationLabel: (durationMs: number, locale?: string) => {
      rowRenders.push(durationMs);
      return actual.formatReticulumDurationLabel(durationMs, locale);
    },
  };
});
vi.mock('./reticulumChannelListLayout', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./reticulumChannelListLayout')>();
  return {
    ...actual,
    reticulumCategoryHeaderMetrics: (
      ...args: Parameters<typeof actual.reticulumCategoryHeaderMetrics>
    ) => {
      headerRenders.count += 1;
      return actual.reticulumCategoryHeaderMetrics(...args);
    },
  };
});

import {
  keepEqualReticulumCategories,
  keepEqualReticulumChannels,
  ReticulumSortableCategory,
  ReticulumSortableChannelButton,
} from './ChatGroup';
import { useReticulumChannelDndSensors } from './reticulumChannelDragSensors';

const last = <T,>(items: readonly T[]): T | undefined =>
  items[items.length - 1];

const DAY = 24 * 60 * 60 * 1000;
const channel = (id: string, days: number) => ({
  archived: false,
  categoryId: 'cat',
  channelId: id,
  createdAt: 1,
  createdBy: 'QAdmin',
  expiryDurationMs: days * DAY,
  groupId: 7,
  name: id,
  position: days,
  updatedAt: 1,
});
// Each channel's auto-delete time names it in rowRenders.
const CHANNELS = [channel('general', 1), channel('dev', 2), channel('ops', 3)];
const EXTRA = channel('news', 4);
const daysOf = (durations: number[]) => durations.map((ms) => ms / DAY);
const CATEGORY = {
  categoryId: 'cat',
  createdAt: 1,
  createdBy: 'QAdmin',
  groupId: 7,
  name: 'Talk',
  position: 0,
  updatedAt: 1,
};

// ChatGroup's handlers are stable (useLatestCallback / useCallback).
const onSelect = () => undefined;
const onContextMenu = () => undefined;
const onCreateChannel = () => undefined;
const onToggleCollapsed = () => undefined;

// What the metadata bridge answers: a fresh copy each time (on phones a
// worker reply), also when nothing changed.
const copied = <T,>(value: T): T => structuredClone(value);

type Controls = {
  rerender: () => void;
  setUnread: (unread: Record<string, number>) => void;
  setChannels: (channels: typeof CHANNELS) => void;
  // As ChatGroup stores a metadata answer.
  loadMetadata: (
    channels: typeof CHANNELS,
    categories: [typeof CATEGORY]
  ) => void;
};

// The probe records what dnd-kit hands a sortable row, as the rows see it.
const probeListeners: unknown[] = [];
function Probe() {
  const { listeners, setNodeRef } = useSortable({ id: 'probe' });
  probeListeners.push(listeners);
  return <div ref={setNodeRef} />;
}

function ActiveId({ onActive }: { onActive: (id: unknown) => void }) {
  const { active } = useDndContext();
  onActive(active?.id ?? null);
  return null;
}

// A channel drawer as ChatGroup builds it: its sensors, a DndContext, the
// category and the rows (admin, so the rows can be dragged).
const renderDrawer = (onActive: (id: unknown) => void = () => undefined) => {
  const controls = {} as Controls;
  const Drawer = () => {
    const [, setTick] = useState(0);
    const [unread, setUnread] = useState<Record<string, number>>({});
    const [channels, setChannels] = useState(CHANNELS);
    const [categories, setCategories] = useState([CATEGORY]);
    controls.rerender = () => setTick((tick) => tick + 1);
    controls.setUnread = setUnread;
    controls.setChannels = setChannels;
    controls.loadMetadata = (nextChannels, nextCategories) => {
      setCategories((previous) =>
        keepEqualReticulumCategories(previous, nextCategories)
      );
      setChannels((previous) =>
        keepEqualReticulumChannels(previous, nextChannels)
      );
    };
    const sensors = useReticulumChannelDndSensors();
    const items = useMemo(
      () => [
        'probe',
        ...channels.map((item) => `reticulum-channel:${item.channelId}`),
      ],
      [channels]
    );
    return (
      <DndContext sensors={sensors}>
        <ActiveId onActive={onActive} />
        <SortableContext items={items} strategy={verticalListSortingStrategy}>
          <Probe />
          <ReticulumSortableCategory
            category={categories[0]}
            isAdmin
            isCollapsed={false}
            onContextMenu={onContextMenu}
            onCreateChannel={onCreateChannel}
            onToggleCollapsed={onToggleCollapsed}
            phone
          >
            {channels.map((item) => (
              <ReticulumSortableChannelButton
                key={item.channelId}
                channel={item}
                hasUnreadMention={false}
                isAdmin
                mentionCount={0}
                onContextMenu={onContextMenu}
                onSelect={onSelect}
                phone
                replyCount={0}
                selected={item.channelId === 'general'}
                textScale="default"
                unreadCount={unread[item.channelId] ?? 0}
              />
            ))}
          </ReticulumSortableCategory>
        </SortableContext>
      </DndContext>
    );
  };
  const view = render(
    <ThemeProvider theme={lightTheme}>
      <Drawer />
    </ThemeProvider>
  );
  return { view, controls };
};

describe('the channel drawer rows', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });

  beforeEach(() => {
    rowRenders.length = 0;
    headerRenders.count = 0;
    probeListeners.length = 0;
  });

  afterEach(cleanup);

  it('do not render again when the list renders with nothing new', () => {
    const { controls } = renderDrawer();
    expect(daysOf(rowRenders)).toEqual(expect.arrayContaining([1, 2, 3]));
    expect(headerRenders.count).toBeGreaterThan(0);
    rowRenders.length = 0;
    headerRenders.count = 0;
    const listenersBefore = last(probeListeners);
    expect(listenersBefore).toBeTruthy();

    act(() => controls.rerender());
    act(() => controls.rerender());

    // dnd-kit hands the rows the same listeners, so nothing has to render.
    expect(last(probeListeners)).toBe(listenersBefore);
    expect(rowRenders).toEqual([]);
    expect(headerRenders.count).toBe(0);
  });

  it('render only the row whose unread count changed', () => {
    const { controls } = renderDrawer();
    rowRenders.length = 0;
    headerRenders.count = 0;

    act(() => controls.setUnread({ dev: 3 }));

    expect(daysOf(rowRenders)).toEqual([2]);
    expect(headerRenders.count).toBe(0);
  });

  it('keep the rows already there when a channel is added', () => {
    const { controls } = renderDrawer();
    rowRenders.length = 0;
    headerRenders.count = 0;

    act(() => controls.setChannels([...CHANNELS, EXTRA]));

    expect(new Set(daysOf(rowRenders))).toEqual(new Set([4]));
    expect(headerRenders.count).toBe(0);
  });

  it('render no row or header for a fresh metadata answer with nothing changed', () => {
    const { controls } = renderDrawer();
    rowRenders.length = 0;
    headerRenders.count = 0;

    act(() => controls.loadMetadata(copied(CHANNELS), copied([CATEGORY])));
    act(() => controls.loadMetadata(copied(CHANNELS), copied([CATEGORY])));

    expect(rowRenders).toEqual([]);
    expect(headerRenders.count).toBe(0);
  });

  it('render only the changed row for a fresh metadata answer', () => {
    const { controls } = renderDrawer();
    rowRenders.length = 0;
    headerRenders.count = 0;

    const answer = copied(CHANNELS);
    answer[1] = { ...answer[1], name: 'developers' };
    act(() => controls.loadMetadata(answer, copied([CATEGORY])));

    expect(daysOf(rowRenders)).toEqual([2]);
    expect(headerRenders.count).toBe(0);
  });

  it('render the header again when its category changes', () => {
    const { controls, view } = renderDrawer();
    rowRenders.length = 0;
    headerRenders.count = 0;

    act(() =>
      controls.loadMetadata(copied(CHANNELS), [
        { ...copied(CATEGORY), name: 'Chat' },
      ])
    );

    expect(headerRenders.count).toBeGreaterThan(0);
    expect(rowRenders).toEqual([]);
    expect(view.getByText('Chat')).toBeTruthy();
  });

  it('still mark the row being dragged', () => {
    let activeId: unknown = null;
    const { view } = renderDrawer((id) => {
      activeId = id;
    });
    const dev = view.getByText('dev').closest('[role="button"]') as HTMLElement;
    expect(dev.getAttribute('aria-pressed')).toBeNull();

    // A keyboard drag (Space) picks the row up, as a held touch does.
    act(() => {
      dev.focus();
      dev.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, code: 'Space' })
      );
    });

    expect(activeId).toBe('reticulum-channel:dev');
    expect(dev.getAttribute('aria-pressed')).toBe('true');
    const general = view
      .getByText('general')
      .closest('[role="button"]') as HTMLElement;
    expect(general.getAttribute('aria-pressed')).toBeNull();
  });
});

describe("a member's channel row", () => {
  afterEach(cleanup);

  it('opens the row menu on a long press, for Mark as read', () => {
    const openMenu = vi.fn();
    const view = render(
      <ThemeProvider theme={lightTheme}>
        <DndContext>
          <SortableContext
            items={['reticulum-channel:dev']}
            strategy={verticalListSortingStrategy}
          >
            <ReticulumSortableChannelButton
              channel={CHANNELS[1]}
              hasUnreadMention={false}
              isAdmin={false}
              mentionCount={0}
              onContextMenu={openMenu}
              onSelect={onSelect}
              phone
              replyCount={0}
              selected={false}
              textScale="default"
              unreadCount={2}
            />
          </SortableContext>
        </DndContext>
      </ThemeProvider>
    );
    fireEvent.contextMenu(view.getByText('dev'));
    expect(openMenu).toHaveBeenCalledTimes(1);
    expect(openMenu.mock.calls[0][1]).toBe(CHANNELS[1]);
  });
  const renderRow = (props: {
    isMuted: boolean;
    hasUnreadMention?: boolean;
    mentionCount?: number;
  }) =>
    render(
      <ThemeProvider theme={lightTheme}>
        <DndContext>
          <SortableContext
            items={['reticulum-channel:dev']}
            strategy={verticalListSortingStrategy}
          >
            <ReticulumSortableChannelButton
              channel={CHANNELS[1]}
              hasUnreadMention={props.hasUnreadMention ?? false}
              isAdmin={false}
              isMuted={props.isMuted}
              mentionCount={props.mentionCount ?? 0}
              onContextMenu={vi.fn()}
              onSelect={onSelect}
              phone
              replyCount={0}
              selected={false}
              textScale="default"
              unreadCount={2}
            />
          </SortableContext>
        </DndContext>
      </ThemeProvider>
    );

  it('shows no unread dot for a channel the reader muted', () => {
    const unreadLabel = i18n.t('group:chat_group.unread_messages');
    const unmuted = renderRow({ isMuted: false });
    expect(unmuted.queryByLabelText(unreadLabel)).not.toBeNull();
    cleanup();

    const muted = renderRow({ isMuted: true });
    expect(muted.queryByLabelText(unreadLabel)).toBeNull();
  });

  it('still shows a mention in a muted channel', () => {
    const view = renderRow({
      isMuted: true,
      hasUnreadMention: true,
      mentionCount: 1,
    });
    expect(view.queryByText('@')).not.toBeNull();
  });
});
