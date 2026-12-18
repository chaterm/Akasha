import { Connection } from '@hocuspocus/server';
import * as Y from 'yjs';

export type AttributedPageMention = {
  mentionId: string;
  userId: string;
  actorId: string;
};

const directActors = new WeakMap<Y.Doc, string>();

// A direct server edit has no websocket origin. Bind its authenticated caller
// for the synchronous transaction without changing Hocuspocus's store origin.
export function withPageMentionActor<T>(
  document: Y.Doc,
  actorId: string | undefined,
  edit: () => T,
): T {
  if (typeof actorId !== 'string' || !actorId) return edit();
  const previous = directActors.get(document);
  directActors.set(document, actorId);
  try {
    return document.transact(edit);
  } finally {
    if (previous) directActors.set(document, previous);
    else directActors.delete(document);
  }
}

function authenticatedActor(
  document: Y.Doc,
  origin: unknown,
): string | undefined {
  if (origin instanceof Connection) {
    if (origin.document !== document || origin.readOnly) return undefined;
    const id = origin.context?.user?.id;
    return typeof id === 'string' && id.length > 0 ? id : undefined;
  }
  return origin == null ? directActors.get(document) : undefined;
}

function mentionIdentity(node: Y.XmlElement) {
  if (
    node.nodeName !== 'mention' ||
    node.getAttribute('entityType') !== 'user'
  ) {
    return;
  }
  const mentionId = node.getAttribute('id');
  const userId = node.getAttribute('entityId');
  if (
    typeof mentionId === 'string' &&
    mentionId &&
    typeof userId === 'string' &&
    userId
  ) {
    return { mentionId, userId };
  }
}

function visitElements(nodes: unknown[], visit: (node: Y.XmlElement) => void) {
  const stack = nodes.filter(
    (node): node is Y.XmlElement => node instanceof Y.XmlElement,
  );
  while (stack.length > 0) {
    const node = stack.pop()!;
    visit(node);
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlElement) stack.push(child);
    }
  }
}

export class PageMentionAttribution {
  private readonly actors = new WeakMap<Y.XmlElement, AttributedPageMention>();

  observe(document: Y.Doc) {
    const fragment = document.getXmlFragment('default');
    const ambiguous = new WeakSet<Y.Transaction>();
    document.on('beforeTransaction', (transaction) => {
      // Buffered changes can be integrated alongside someone else's update.
      // In that case the resulting changes do not have one trustworthy actor.
      if (document.store.pendingStructs || document.store.pendingDs) {
        ambiguous.add(transaction);
      }
    });
    fragment.observeDeep((events, transaction) => {
      const actorId = ambiguous.has(transaction)
        ? undefined
        : authenticatedActor(document, transaction.origin);
      const record = (node: Y.XmlElement) => {
        const identity = mentionIdentity(node);
        if (identity && actorId)
          this.actors.set(node, { ...identity, actorId });
        else this.actors.delete(node);
      };

      for (const event of events) {
        if (!(event instanceof Y.YXmlEvent)) continue;
        const { target } = event;
        if (target instanceof Y.XmlElement && target.nodeName === 'mention') {
          const changed = (key: string) => {
            const change = event.changes.keys.get(key);
            return change && change.oldValue !== target.getAttribute(key);
          };
          if (changed('entityId') || changed('entityType')) {
            // Choosing a different recipient is a new action.
            record(target);
          } else if (changed('id')) {
            // Updating an anchor must not reassign an existing mention.
            const identity = mentionIdentity(target);
            const actor = this.actors.get(target);
            if (identity && actor?.userId === identity.userId) {
              this.actors.set(target, { ...identity, actorId: actor.actorId });
            } else {
              this.actors.delete(target);
            }
          }
        }
        for (const { insert } of event.changes.delta) {
          if (Array.isArray(insert)) visitElements(insert, record);
        }
      }
    });
  }

  snapshot(document: Y.Doc): AttributedPageMention[] {
    const mentions = new Map<string, AttributedPageMention | undefined>();
    visitElements(document.getXmlFragment('default').toArray(), (node) => {
      const identity = mentionIdentity(node);
      if (!identity) return;
      const { mentionId, userId } = identity;
      const attributed = this.actors.get(node);
      const matches =
        attributed?.mentionId === mentionId && attributed.userId === userId;
      // Ignore duplicate IDs rather than choosing an ambiguous attribution.
      mentions.set(
        mentionId,
        !mentions.has(mentionId) && matches ? attributed : undefined,
      );
    });
    return [...mentions.values()].filter(
      (mention): mention is AttributedPageMention => !!mention,
    );
  }
}
