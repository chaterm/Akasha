const CONTAINER_BLOCK_NODE_TYPES = [
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'pageBreak',
  'bulletList',
  'orderedList',
  'taskList',
  'image',
  'video',
  'audio',
  'attachment',
  'callout',
  'panel',
  'details',
  'mathBlock',
  'table',
  'drawio',
  'excalidraw',
  'embed',
  'pdf',
  'subpages',
  'transclusionReference',
  'transclusionSource',
  'toc',
  'fileList',
  'columns',
  'youtube',
] as const;

function contentExpression(
  nodeTypes: readonly string[],
  quantifier: '+' | '*',
): string {
  return `(${nodeTypes.join(' | ')})${quantifier}`;
}

export const CONTAINER_CONTENT_EXPRESSION = contentExpression(
  CONTAINER_BLOCK_NODE_TYPES,
  '+',
);

export const OPTIONAL_CONTAINER_CONTENT_EXPRESSION = contentExpression(
  CONTAINER_BLOCK_NODE_TYPES,
  '*',
);

export const CALLOUT_CONTENT_EXPRESSION = contentExpression(
  CONTAINER_BLOCK_NODE_TYPES,
  '+',
);
