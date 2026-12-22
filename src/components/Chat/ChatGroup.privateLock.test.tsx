import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { Tooltip } from '@mui/material';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import { ThemeProvider } from '@mui/material/styles';
import * as React from 'react';
import type { ReactElement } from 'react';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';
import componentSource from './ChatGroup.tsx?raw';
import { PrivateGroupLock } from './PrivateGroupLock';

// The lock before a private group's name at the top of its channel list
// means a private group. As in Hub 3.1, Q-Chat calls it "Private group":
// "End-to-end encrypted" beside it says whether the messages are encrypted,
// and a private group may not encrypt yet. The legacy chat encrypts every
// private group's messages, so there it stays "Private Encrypted Group".

const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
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

/** `{isPrivate && (…)}`: the lock before the group's name. */
const privateLock = findAll(
  (node) =>
    ts.isJsxExpression(node) &&
    !!node.expression &&
    ts.isBinaryExpression(node.expression) &&
    node.expression.left.getText(source) === 'isPrivate' &&
    node.expression.getText(source).includes('Lock')
) as ts.JsxExpression[];

const renderHeaderLock = ({
  reticulumChatEnabled,
  isPrivate = true,
}: {
  reticulumChatEnabled: boolean;
  isPrivate?: boolean | null;
}) => {
  const element = runInNewContext(
    ts.transpileModule(`(${privateLock[0].expression!.getText(source)})`, {
      compilerOptions: {
        jsx: ts.JsxEmit.React,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: 'expression.tsx',
    }).outputText,
    {
      isMobile: true,
      isPrivate,
      LockRoundedIcon,
      PrivateGroupLock,
      React,
      reticulumChatEnabled,
      t: i18n.t.bind(i18n),
      Tooltip,
    }
  ) as ReactElement | false | null;
  const { container } = render(
    <ThemeProvider theme={darkTheme}>
      <div data-testid="header-lock">{element}</div>
    </ThemeProvider>
  );
  return container;
};

/** The tooltip a mouse gets over the lock. */
const hoverTooltip = () => {
  const lock = screen.getByTestId('header-lock').firstElementChild!;
  fireEvent.mouseOver(lock);
  act(() => {
    vi.advanceTimersByTime(800);
  });
  return screen.getByRole('tooltip').textContent;
};

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the lock before a private group name in its chat', () => {
  it('is found once', () => {
    expect(privateLock).toHaveLength(1);
  });

  it('says "Private group" in Q-Chat, and "Private Encrypted Group" in the legacy chat', () => {
    vi.useFakeTimers();
    renderHeaderLock({ reticulumChatEnabled: true });
    expect(hoverTooltip()).toBe('Private group');
    cleanup();
    renderHeaderLock({ reticulumChatEnabled: false });
    expect(hoverTooltip()).toBe('Private Encrypted Group');
  });

  it('is named "Private group" in Q-Chat, also when held on a phone', () => {
    vi.useFakeTimers();
    renderHeaderLock({ reticulumChatEnabled: true });
    const lock = screen.getByRole('img', { name: 'Private group' });
    fireEvent.touchStart(lock, { touches: [{ clientX: 10, clientY: 10 }] });
    act(() => {
      vi.advanceTimersByTime(460);
    });
    expect(screen.getByRole('tooltip')).toHaveTextContent(/^Private group$/);
  });

  it('is named "Private Encrypted Group" in the legacy chat', () => {
    renderHeaderLock({ reticulumChatEnabled: false });
    expect(
      screen.getByRole('img', { name: 'Private Encrypted Group' })
    ).toBeInTheDocument();
  });

  it('is not shown for an open group', () => {
    renderHeaderLock({ reticulumChatEnabled: true, isPrivate: false });
    expect(screen.queryByRole('img')).toBeNull();
  });
});
