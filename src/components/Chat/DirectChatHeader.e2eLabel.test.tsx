import { render, screen, within } from '@testing-library/react';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import { setQdnAvatarCacheForTests } from '../../lib/qdnAvatars/defaultCache';
import { createAvatarTestHarness } from '../../lib/qdnAvatars/testHarness';
import chatDirectSource from './ChatDirect.tsx?raw';
import {
  DirectChatHeader,
  type DirectChatHeaderProps,
} from './DirectChatHeader';

// "End-to-end encrypted" in a direct message, while the next message there
// is sealed (as Hub's DM header): a lock after the partner's name on phones,
// where the header keeps its two lines, and the words under the name on
// desktop.
vi.mock('../../utils/globalApi', () => ({ getBaseApiReact: () => '' }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));

const never = () => new Promise<Response>(() => {});

const renderHeader = (overrides: Partial<DirectChatHeaderProps> = {}) =>
  render(
    <DirectChatHeader
      {...{
        isMobile: true,
        reticulumDirectUiEnabled: true,
        isNewChat: false,
        isSelfDirect: false,
        partner: { name: 'Alice', address: 'QAliceAddress' },
        onClose: vi.fn(),
        peerOnline: true,
        peerHidden: false,
        unhideBusy: false,
        onUnhide: vi.fn(),
        isFriend: true,
        friendActionBusy: false,
        onToggleFriend: vi.fn(),
        call: {
          enabled: true,
          connected: false,
          ringing: false,
          blockedByFriend: false,
          blockedByP2p: false,
          p2pBlockedTooltip: '',
          onStart: vi.fn(),
          onHangUp: vi.fn(),
        },
        ...overrides,
      }}
    />
  );

beforeAll(async () => {
  await i18n.changeLanguage('en');
  setQdnAvatarCacheForTests(createAvatarTestHarness({ handler: never }).cache);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('DirectChatHeader: "End-to-end encrypted"', () => {
  it('phones: a lock after the name, no extra line', () => {
    renderHeader({ encrypted: true });
    const lock = screen.getByRole('img', { name: 'End-to-end encrypted' });
    expect(lock.getAttribute('data-variant')).toBe('icon');
    const name = screen.getByText('Alice');
    expect(name.parentElement?.contains(lock)).toBe(true);
    expect(
      name.compareDocumentPosition(lock) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    // The presence line stays the second and last line.
    expect(screen.queryByText('End-to-end encrypted')).toBeNull();
    expect(screen.getByTestId('direct-header-presence')).toBeTruthy();
  });

  it('desktop: the words under the name', () => {
    renderHeader({ encrypted: true, isMobile: false });
    const label = screen.getByTestId('e2e-encrypted-label');
    expect(label.getAttribute('data-variant')).toBe('line');
    expect(label).toHaveTextContent('End-to-end encrypted');
    expect(
      within(label.parentElement as HTMLElement).getByText('Alice')
    ).toBeTruthy();
  });

  it('shows nothing in a conversation that does not encrypt', () => {
    renderHeader();
    expect(screen.queryByTestId('e2e-encrypted-label')).toBeNull();
    renderHeader({ isMobile: false });
    expect(screen.queryByTestId('e2e-encrypted-label')).toBeNull();
  });
});

// ChatDirect's use of it, read with the TS AST: the hook's own answer, only
// in the Reticulum DM.
const source = ts.createSourceFile(
  'ChatDirect.tsx',
  chatDirectSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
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

describe('ChatDirect', () => {
  it('takes the e2e state from useReticulumDirectChat', () => {
    const bindings = findAll(
      (node) =>
        ts.isVariableDeclaration(node) &&
        !!node.initializer &&
        ts.isCallExpression(node.initializer) &&
        node.initializer.expression.getText(source) ===
          'useReticulumDirectChat' &&
        ts.isObjectBindingPattern(node.name)
    ) as ts.VariableDeclaration[];
    expect(bindings).toHaveLength(1);
    const e2e = (bindings[0].name as ts.ObjectBindingPattern).elements.find(
      (element) => element.propertyName?.getText(source) === 'e2e'
    );
    expect(e2e?.name.getText(source)).toBe('reticulumDirectE2e');
  });

  it('hands the header "encrypted" while the next DM is sealed', () => {
    const headers = findAll(
      (node) =>
        ts.isJsxSelfClosingElement(node) &&
        node.tagName.getText(source) === 'DirectChatHeader'
    ) as ts.JsxSelfClosingElement[];
    expect(headers).toHaveLength(1);
    const prop = headers[0].attributes.properties.find(
      (attribute) =>
        ts.isJsxAttribute(attribute) &&
        attribute.name.getText(source) === 'encrypted'
    ) as ts.JsxAttribute | undefined;
    expect(prop).toBeTruthy();
    const expression = (prop!.initializer as ts.JsxExpression).expression!;
    const encrypted = (
      reticulumDirectUiEnabled: boolean,
      reticulumDirectE2e: unknown
    ) =>
      runInNewContext(
        ts.transpileModule(`(${expression.getText(source)})`, {
          compilerOptions: { target: ts.ScriptTarget.ES2020 },
        }).outputText,
        { reticulumDirectE2e, reticulumDirectUiEnabled }
      );
    expect(encrypted(true, { known: true, sealsNext: true })).toBe(true);
    expect(encrypted(true, { known: true, sealsNext: false })).toBe(false);
    expect(encrypted(true, { known: false, sealsNext: false })).toBe(false);
    expect(encrypted(false, { known: true, sealsNext: true })).toBe(false);
    expect(encrypted(true, undefined)).toBe(false);
  });
});
