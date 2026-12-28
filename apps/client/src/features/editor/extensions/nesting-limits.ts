import { Extension } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Plugin } from "@tiptap/pm/state";
import {
  findStructuralViolation,
  isWithinNestingLimits,
} from "@docmost/editor-ext";

export const NestingLimits = Extension.create({
  name: "nestingLimits",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        filterTransaction: (transaction) => {
          if (!transaction.docChanged || isChangeOrigin(transaction)) {
            return true;
          }
          const beforeNestingValid = isWithinNestingLimits(transaction.before);
          const beforeStructureValid =
            findStructuralViolation(transaction.before) === null;
          if (beforeNestingValid && !isWithinNestingLimits(transaction.doc)) {
            return false;
          }
          if (
            beforeStructureValid &&
            findStructuralViolation(transaction.doc) !== null
          ) {
            return false;
          }
          return true;
        },
      }),
    ];
  },
});
