/**
 * A file sent in parts goes to one node. A node joins whatever parts it has
 * and does not say that some are missing, so a file with its parts on two
 * nodes would be published damaged, and paid for. The upload stops once GO
 * uses another node, and can start over there.
 */
import i18n from 'i18next';
import { createEndpoint, getBaseApi } from '../../background/background';
import { NodeNoAnswerError } from './nodeAnswer';

/** The node GO uses now, without the "/" its saved address may end in. */
export const nodeInUse = async (): Promise<string> =>
  String(await getBaseApi()).replace(/\/+$/, '');

/** Throws, as after a node that did not answer, once GO uses another node. */
export async function throwIfNodeChanged(node: string): Promise<void> {
  if ((await nodeInUse()) === node) return;
  throw new NodeNoAnswerError(
    i18n.t('question:message.error.account_changed', {
      postProcess: 'capitalizeFirstChar',
    })
  );
}

/** The URL of `endpoint` on `node`; throws once GO uses another node. */
export async function endpointOnNode(
  node: string,
  endpoint: string
): Promise<string> {
  const url = await createEndpoint(endpoint);
  // After the URL is made, so that it is surely one of this node.
  await throwIfNodeChanged(node);
  return url;
}
