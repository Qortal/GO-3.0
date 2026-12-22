import { fireEvent, render, screen } from '@testing-library/react';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import componentSource from './ChatGroup.tsx?raw';
import { ReticulumAdminChannelKeyNotice } from './ReticulumAdminChannelKeyNotice';

// An admin who picks "Admin" access in the create or settings dialog while
// the group has no admin key yet sees why right away, under the access
// options, with a way to the Admin keys panel where the key is made (not
// only as an error after Create or Save).

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('ReticulumAdminChannelKeyNotice', () => {
  it('says the admin key is needed and opens the Admin keys panel', () => {
    const onOpenAdminKeys = vi.fn();
    render(
      <ReticulumAdminChannelKeyNotice
        adminsOnly
        needsAdminKey
        onOpenAdminKeys={onOpenAdminKeys}
      />
    );
    expect(
      screen.getByTestId('admin-channel-needs-admin-key')
    ).toHaveTextContent(
      'A channel only admins can read needs the admin key first.'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Admin keys' }));
    expect(onOpenAdminKeys).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for other access, or once the group has the key', () => {
    const { rerender } = render(
      <ReticulumAdminChannelKeyNotice
        adminsOnly={false}
        needsAdminKey
        onOpenAdminKeys={vi.fn()}
      />
    );
    expect(screen.queryByTestId('admin-channel-needs-admin-key')).toBeNull();
    rerender(
      <ReticulumAdminChannelKeyNotice
        adminsOnly
        needsAdminKey={false}
        onOpenAdminKeys={vi.fn()}
      />
    );
    expect(screen.queryByTestId('admin-channel-needs-admin-key')).toBeNull();
  });
});

// The two dialogs' use of it, read from ChatGroup's own code with the TS AST
// (as ChatGroup.channelAudience.test.ts does).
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
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText,
    scope
  );

const constant = (name: string) => {
  let value: unknown;
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(source) === name &&
      node.initializer
    ) {
      value = evaluate(node.initializer, {});
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return value;
};

const ACCESS = {
  regular: constant('RETICULUM_CHANNEL_ACCESS_REGULAR'),
  adminWrite: constant('RETICULUM_CHANNEL_ACCESS_ADMIN_WRITE'),
  adminPrivate: constant('RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE'),
};

type Usage = { props: Map<string, ts.Expression>; insideDialogOf: string };

/** Each <ReticulumAdminChannelKeyNotice />, with the dialog it sits in. */
const usages = (): Usage[] => {
  const found: Usage[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxSelfClosingElement(node) &&
      node.tagName.getText(source) === 'ReticulumAdminChannelKeyNotice'
    ) {
      const props = new Map<string, ts.Expression>();
      for (const attribute of node.attributes.properties) {
        if (
          ts.isJsxAttribute(attribute) &&
          attribute.initializer &&
          ts.isJsxExpression(attribute.initializer) &&
          attribute.initializer.expression
        ) {
          props.set(
            attribute.name.getText(source),
            attribute.initializer.expression
          );
        }
      }
      // The nearest <Dialog open={…}> around it.
      let parent: ts.Node | undefined = node.parent;
      let insideDialogOf = '';
      while (parent && !insideDialogOf) {
        if (
          ts.isJsxElement(parent) &&
          parent.openingElement.tagName.getText(source) === 'Dialog'
        ) {
          const open = parent.openingElement.attributes.properties.find(
            (attribute) =>
              ts.isJsxAttribute(attribute) &&
              attribute.name.getText(source) === 'open'
          );
          insideDialogOf = open?.getText(source) ?? '?';
        }
        parent = parent.parent;
      }
      found.push({ props, insideDialogOf });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

const usageIn = (dialogOpen: string) => {
  const matches = usages().filter((usage) =>
    usage.insideDialogOf.includes(dialogOpen)
  );
  expect(matches, dialogOpen).toHaveLength(1);
  return matches[0];
};

describe("ChatGroup's channel dialogs", () => {
  const cases = [
    {
      dialog: 'create',
      open: 'isCreateReticulumChannelOpen',
      accessName: 'newReticulumChannelAccessMode',
    },
    {
      dialog: 'settings',
      open: 'reticulumChannelSettingsOpen',
      accessName: 'reticulumChannelAccessMode',
    },
  ];

  it.each(cases)(
    'the $dialog dialog shows the notice for admins-only access without an admin key',
    ({ open, accessName }) => {
      const usage = usageIn(open);
      const needsAdminKey = usage.props.get('needsAdminKey');
      const adminsOnly = usage.props.get('adminsOnly');
      expect(needsAdminKey?.getText(source)).toBe(
        'reticulumAdminChannelNeedsAdminKey'
      );
      const adminsOnlyFor = (access: unknown) =>
        evaluate(adminsOnly!, {
          [accessName]: access,
          isEditingReticulumSystemChannel: false,
          RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE: ACCESS.adminPrivate,
        });
      expect(adminsOnlyFor(ACCESS.adminPrivate)).toBe(true);
      expect(adminsOnlyFor(ACCESS.adminWrite)).toBe(false);
      expect(adminsOnlyFor(ACCESS.regular)).toBe(false);
    }
  );

  it("the settings dialog shows none for a built-in channel (it can't be admins only)", () => {
    const adminsOnly = usageIn('reticulumChannelSettingsOpen').props.get(
      'adminsOnly'
    );
    expect(
      evaluate(adminsOnly!, {
        reticulumChannelAccessMode: ACCESS.adminPrivate,
        isEditingReticulumSystemChannel: true,
        RETICULUM_CHANNEL_ACCESS_ADMIN_PRIVATE: ACCESS.adminPrivate,
      })
    ).toBe(false);
  });

  it.each(cases)(
    "the $dialog dialog's button opens the Admin keys panel by the button",
    ({ open }) => {
      const onOpen = usageIn(open).props.get('onOpenAdminKeys');
      const toggleReticulumAdminFromEvent = vi.fn();
      const rect = { bottom: 40, height: 20, left: 10, top: 20, width: 80 };
      evaluate(onOpen!, { toggleReticulumAdminFromEvent })({
        currentTarget: { getBoundingClientRect: () => rect },
      });
      expect(toggleReticulumAdminFromEvent).toHaveBeenCalledWith({
        anchorRect: rect,
      });
    }
  );
});
