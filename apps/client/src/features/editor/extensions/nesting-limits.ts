import { Extension } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Plugin } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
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
          // Typing or deleting text within one textblock cannot change block
          // placement. Avoid four full-tree walks on each keystroke.
          const [step] = transaction.steps;
          if (
            transaction.steps.length === 1 &&
            step instanceof ReplaceStep &&
            (step.slice.size === 0 ||
              (step.slice.content.childCount === 1 &&
                step.slice.content.firstChild.isText))
          ) {
            const from = transaction.before.resolve(step.from);
            if (
              from.parent.isTextblock &&
              from.sameParent(transaction.before.resolve(step.to))
            ) {
              return true;
            }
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
