import { DndContext } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { cleanup, render, screen, within } from '@testing-library/react';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import ts from 'typescript';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import componentSource from './ChatGroup.tsx?raw';
import {
  ReticulumPhoneChannelOpener,
  ReticulumSortableChannelButton,
} from './ChatGroup';
import { isAdminsOnlyChannel } from './groupChannelAudience';

// The "Admins only" mark on channels only admins read: the shield on the
// channel's row (drawer and sidebar), after the channel's name on the phone
// header's channel line, and the chip beside it in the wider header. The
// built-in General and Qortal Land channels are never admins only.

const TOOLTIP = "Only the group's admins can read this";

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

afterEach(cleanup);

const channel = (channelId: string, readMode?: 'members' | 'admins') => ({
  archived: false,
  categoryId: 'cat',
  channelId,
  createdAt: 1,
  createdBy: 'QAdmin',
  groupId: 7,
  name: channelId,
  position: 0,
  readMode,
  updatedAt: 1,
  writeMode: readMode,
});

const renderRow = (item: ReturnType<typeof channel>, phone = true) =>
  render(
    <DndContext>
      <SortableContext items={[`reticulum-channel:${item.channelId}`]}>
        <ReticulumSortableChannelButton
          channel={item}
          hasUnreadMention={false}
          isAdmin
          mentionCount={0}
          onContextMenu={vi.fn()}
          onSelect={vi.fn()}
          phone={phone}
          replyCount={0}
          selected={false}
          textScale="default"
          unreadCount={0}
        />
      </SortableContext>
    </DndContext>
  );

describe('a channel row', () => {
  it.each([true, false])(
    'shows the shield on a channel only admins read (phone: %s)',
    (phone) => {
      renderRow(channel('staff', 'admins'), phone);
      const row = screen.getByRole('button', { name: /staff/ });
      const shield = within(row).getByTestId('admins-only-badge');
      expect(shield.getAttribute('aria-label')).toBe(TOOLTIP);
      expect(shield.getAttribute('data-variant')).toBe('channel');
    }
  );

  it('shows nothing on a channel members read, or a built-in channel', () => {
    renderRow(channel('chat', 'members'));
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
    cleanup();
    renderRow(channel('news'));
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
    cleanup();
    renderRow(channel('general', 'admins'));
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
  });
});

describe('the phone header channel line', () => {
  const renderOpener = (adminsOnly?: boolean, encrypted?: boolean) =>
    render(
      <ReticulumPhoneChannelOpener
        adminsOnly={adminsOnly}
        channelName="staff"
        encrypted={encrypted}
        groupName="Qortal Project"
        onToggle={vi.fn()}
        open={false}
      />
    );

  it('puts the shield after the channel name of an admins-only channel', () => {
    renderOpener(true);
    // The button's own name stands for what is in it, the shield included.
    const opener = screen.getByRole('button', {
      name: 'Show channels, Admins only',
    });
    const shield = within(opener).getByTestId('admins-only-badge');
    expect(shield.getAttribute('data-variant')).toBe('channel');
    expect(
      within(opener).getByText('staff').compareDocumentPosition(shield) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('shows no shield otherwise', () => {
    renderOpener();
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show channels' })).toBeTruthy();
  });

  it('names both marks in an encrypted group', () => {
    renderOpener(true, true);
    expect(
      screen.getByRole('button', {
        name: 'Show channels, End-to-end encrypted, Admins only',
      })
    ).toBeTruthy();
  });
});

// ChatGroup's own header, read with the TS AST (as the other ChatGroup
// tests do): what it hands the phone opener and when the chip shows.
const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

const evaluate = (node: ts.Node, scope: Record<string, unknown>) =>
  runInNewContext(
    ts.transpileModule(`(${node.getText(source)})`, {
      compilerOptions: {
        jsx: ts.JsxEmit.React,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: 'expression.tsx',
    }).outputText,
    scope
  );

const findAll = (match: (node: ts.Node) => boolean) => {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (match(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

const SELECTED = [
  [channel('staff', 'admins'), true],
  [channel('chat', 'members'), false],
  [channel('general', 'admins'), false],
  [undefined, false],
] as const;

describe("ChatGroup's channel header", () => {
  it('hands the phone opener whether the open channel is admins only', () => {
    const openers = findAll(
      (node) =>
        ts.isJsxSelfClosingElement(node) &&
        node.tagName.getText(source) === 'ReticulumPhoneChannelOpener'
    ) as ts.JsxSelfClosingElement[];
    expect(openers).toHaveLength(1);
    const prop = openers[0].attributes.properties.find(
      (attribute) =>
        ts.isJsxAttribute(attribute) &&
        attribute.name.getText(source) === 'adminsOnly'
    ) as ts.JsxAttribute | undefined;
    expect(prop).toBeTruthy();
    const expression = (prop!.initializer as ts.JsxExpression).expression!;
    for (const [selectedReticulumChannel, expected] of SELECTED) {
      expect(
        evaluate(expression, { isAdminsOnlyChannel, selectedReticulumChannel })
      ).toBe(expected);
    }
  });

  it('shows the "Admins only" chip beside an admins-only channel\'s name', () => {
    // The innermost {…} holding the chip and reading the open channel.
    const chips = (
      findAll(
        (node) =>
          ts.isJsxExpression(node) &&
          !!node.expression &&
          node.getText(source).includes('<AdminsOnlyBadge variant="chip"') &&
          node.getText(source).includes('(selectedReticulumChannel)')
      ) as ts.JsxExpression[]
    ).filter(
      (node) =>
        !ts.isJsxElement(node.expression!) &&
        !node.getText(source).slice(1).includes('{')
    );
    expect(chips).toHaveLength(1);
    for (const [selectedReticulumChannel, expected] of SELECTED) {
      const shown = evaluate(chips[0].expression!, {
        AdminsOnlyBadge: () => null,
        isAdminsOnlyChannel,
        React,
        selectedReticulumChannel,
      });
      expect(Boolean(shown)).toBe(expected);
    }
  });
});
