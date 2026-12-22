import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import componentSource from './ChatGroup.tsx?raw';
import {
  NULL_OWNER_ADDRESS,
  mayAdminSetGroupAvatar,
} from '../Group/groupAvatarName';

// Which group avatar dialog ChatGroup opens, and that its Q-Manager counts
// for the account panel's reload offer, in ChatGroup's own code. Lifted out
// of the component with the TS AST, as ChatGroup.channelAudience.test.ts
// does.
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
    }).outputText,
    scope
  );

const find = <T extends ts.Node>(
  label: string,
  matches: (node: ts.Node) => node is T
): T => {
  const found: T[] = [];
  const visit = (node: ts.Node) => {
    if (matches(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(found, label).toHaveLength(1);
  return found[0];
};

const declarationOf = (name: string) =>
  find(
    name,
    (node): node is ts.VariableDeclaration =>
      ts.isVariableDeclaration(node) && node.name.getText(source) === name
  );

const tagOf = (node: ts.JsxSelfClosingElement | ts.JsxElement) =>
  ts.isJsxElement(node)
    ? node.openingElement.tagName.getText(source)
    : node.tagName.getText(source);

const attributesOf = (node: ts.JsxSelfClosingElement | ts.JsxElement) =>
  ts.isJsxElement(node)
    ? node.openingElement.attributes.properties
    : node.attributes.properties;

/** The JSX attribute `name`: its expression, or true when given bare. */
const attribute = (
  node: ts.JsxSelfClosingElement | ts.JsxElement,
  name: string
): ts.Expression | true | undefined => {
  const found = attributesOf(node).find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText(source) === name
  );
  if (!found) return undefined;
  if (!found.initializer) return true;
  return ts.isJsxExpression(found.initializer)
    ? found.initializer.expression
    : undefined;
};

/** The one <`tag`> in ChatGroup for which `pick` says yes. */
const element = (
  tag: string,
  pick: (node: ts.JsxSelfClosingElement | ts.JsxElement) => boolean = () => true
) =>
  find(
    `<${tag}>`,
    (node): node is ts.JsxSelfClosingElement | ts.JsxElement =>
      (ts.isJsxSelfClosingElement(node) || ts.isJsxElement(node)) &&
      tagOf(node) === tag &&
      pick(node)
  );

const ME = 'QMyAddress';

/** Whether ChatGroup lets this account change the avatar as an admin. */
const canChangeAsAdmin = ({
  roles,
  ready = true,
}: {
  roles: Record<string, string>;
  ready?: boolean;
}) => {
  const ownerAddress = evaluate(
    (
      declarationOf('reticulumGroupOwnerAddress')
        .initializer as ts.CallExpression
    ).arguments[0],
    { reticulumPrivilegedMemberRolesByAddress: roles, Object }
  )();
  return evaluate(declarationOf('canChangeAdminGroupAvatar').initializer!, {
    Boolean,
    mayAdminSetGroupAvatar,
    myAddress: ME,
    reticulumGroupOwnerAddress: ownerAddress,
    reticulumMemberRolesByAddress: roles,
    reticulumMemberRolesReadyForSelectedGroup: ready,
  });
};

describe("ChatGroup's group avatar dialogs", () => {
  const nullOwned = { [NULL_OWNER_ADDRESS]: 'owner', [ME]: 'admin' };

  it('lets an admin of a group owned by the null account change its avatar', () => {
    expect(canChangeAsAdmin({ roles: nullOwned })).toBe(true);
    // Not before the roles are read, not a member, not under a named owner.
    expect(canChangeAsAdmin({ roles: nullOwned, ready: false })).toBe(false);
    expect(
      canChangeAsAdmin({
        roles: { [NULL_OWNER_ADDRESS]: 'owner', [ME]: 'member' },
      })
    ).toBe(false);
    expect(
      canChangeAsAdmin({ roles: { QNamedOwner: 'owner', [ME]: 'admin' } })
    ).toBe(false);
  });

  it("offers Change group avatar in the group's menu to the owner and to such an admin", () => {
    const onChangeAvatar = attribute(
      element(
        'ContextMenu',
        (node) => attribute(node, 'onChangeAvatar') !== undefined
      ),
      'onChangeAvatar'
    );
    const offered = (
      isGroupOwner: boolean,
      canChangeAdminGroupAvatar: boolean
    ) => {
      const setIsGroupAvatarDialogOpen = vi.fn();
      const handler = evaluate(onChangeAvatar as ts.Expression, {
        canChangeAdminGroupAvatar,
        isGroupOwner,
        setIsGroupAvatarDialogOpen,
      });
      handler?.();
      return { handler, setIsGroupAvatarDialogOpen };
    };
    for (const [isOwner, isAdmin] of [
      [true, false],
      [false, true],
    ]) {
      const { handler, setIsGroupAvatarDialogOpen } = offered(isOwner, isAdmin);
      expect(handler).toBeTypeOf('function');
      expect(setIsGroupAvatarDialogOpen).toHaveBeenCalledWith(true);
    }
    expect(offered(false, false).handler).toBeUndefined();
  });

  it("opens the admin's dialog for such an admin, and the owner's dialog otherwise", () => {
    // {isGroupAvatarDialogOpen && … && (<GroupAvatarAdminDialog … />)}
    const adminDialog = element('GroupAvatarAdminDialog');
    let shownWhen: ts.Expression | undefined;
    for (let node: ts.Node = adminDialog; node; node = node.parent) {
      if (
        ts.isJsxExpression(node) &&
        node.expression &&
        ts.isBinaryExpression(node.expression)
      ) {
        shownWhen = node.expression.left;
        break;
      }
    }
    const ownerDialogOpen = attribute(
      element(
        'GroupAvatar',
        (node) => attribute(node, 'dialogOpen') !== undefined
      ),
      'dialogOpen'
    );
    const dialogs = (canChangeAdminGroupAvatar: boolean) => {
      const scope = {
        canChangeAdminGroupAvatar,
        isGroupAvatarDialogOpen: true,
      };
      return {
        admin: Boolean(evaluate(shownWhen!, scope)),
        owner: Boolean(evaluate(ownerDialogOpen as ts.Expression, scope)),
      };
    };

    expect(dialogs(true)).toEqual({ admin: true, owner: false });
    expect(dialogs(false)).toEqual({ admin: false, owner: true });
  });
});

describe("ChatGroup's Q-Manager", () => {
  it('counts among the Q-Apps the account panel offers to reload after a name switch', () => {
    const qManager = element('AppViewerContainer', (node) => {
      const app = attribute(node, 'app');
      return (
        app !== true &&
        app !== undefined &&
        ts.isObjectLiteralExpression(app) &&
        evaluate(app, { selectedGroup: 1 })?.name === 'Q-Manager'
      );
    });
    expect(attribute(qManager, 'outsideStrip')).toBe(true);
  });
});
