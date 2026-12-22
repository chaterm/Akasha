import { getSchema } from '@tiptap/core';
import { Node as PMNode } from '@tiptap/pm/model';
import {
  createTextMeasure,
  fitTableColumnsInNode,
} from '@docmost/editor-ext';
import { tiptapExtensions } from '../../../collaboration/collaboration.util';

const IMPORT_CONTENT_WIDTH = 720;

let importSchema: ReturnType<typeof getSchema> | null = null;

export function fitImportedTableColumns(json: any) {
  if (!importSchema) importSchema = getSchema(tiptapExtensions);
  const node = PMNode.fromJSON(importSchema, json);
  const fitted = fitTableColumnsInNode(node, {
    measure: createTextMeasure(),
    availableWidth: IMPORT_CONTENT_WIDTH,
    skipTablesWithExplicitWidths: true,
  });
  return fitted.toJSON();
}
