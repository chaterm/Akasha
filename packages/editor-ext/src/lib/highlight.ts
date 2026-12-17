import {
  Highlight as TiptapHighlight,
  type HighlightOptions,
} from "@tiptap/extension-highlight";
import { normalizeColorValue } from "./color-value";

export const Highlight = TiptapHighlight.extend<HighlightOptions>({
  addAttributes() {
    return {
      ...this.parent?.(),
      color: {
        default: null,
        parseHTML: (element) =>
          normalizeColorValue(
            element.getAttribute("data-color") || element.style.backgroundColor,
          ),
        renderHTML: (attributes) => {
          const color = normalizeColorValue(attributes.color);

          if (!color) {
            return {};
          }

          return {
            "data-color": color,
            style: `--highlight-color: ${color}; background-color: ${color}; color: inherit`,
          };
        },
      },
      colorName: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute("data-highlight-color-name") || null,
        renderHTML: (attributes) => {
          if (!attributes.colorName) {
            return {};
          }
          return {
            "data-highlight-color-name": attributes.colorName.toLowerCase(),
          };
        },
      },
    };
  },
});
