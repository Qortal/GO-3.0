import { Fragment, Slice } from '@tiptap/pm/model';
import type { Node } from '@tiptap/pm/model';

type KnownMention = { id: string; label: string };

/** The name a mention is shown with. */
export const renderMentionLabel = (node: {
  attrs: Record<string, unknown>;
}): string => String(node.attrs.label ?? node.attrs.id ?? '').replace(/^@/, '');

/**
 * What is pasted or dropped into a message box: a mention stays one when its
 * id and its name belong together in the box's own list, and is the name as
 * text otherwise.
 */
export const withKnownMentions = (
  slice: Slice,
  known: KnownMention[]
): Slice => {
  const isKnown = ({ attrs }: Node) =>
    known.some(({ id, label }) => id === attrs.id && label === attrs.label);
  const replaced = (content: Fragment): Fragment => {
    const nodes: Node[] = [];
    content.forEach((node) => {
      if (node.type.name !== 'mention' || isKnown(node)) {
        nodes.push(node.isLeaf ? node : node.copy(replaced(node.content)));
        return;
      }
      const name = renderMentionLabel(node);
      if (name) nodes.push(node.type.schema.text(name, node.marks));
    });
    return Fragment.fromArray(nodes);
  };
  return new Slice(replaced(slice.content), slice.openStart, slice.openEnd);
};
