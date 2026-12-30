import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { normalizeColorValue } from "@docmost/editor-ext";

const STYLE_ATTR_RE = /\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi;

const CSS_WIDE_COLOR_KEYWORDS = new Set([
  "inherit",
  "initial",
  "unset",
  "revert",
  "currentcolor",
]);

const extractTextColor = (style: string): string | null => {
  let color: string | null = null;

  for (const declaration of style.split(";")) {
    const separator = declaration.indexOf(":");

    if (separator === -1) {
      continue;
    }

    if (declaration.slice(0, separator).trim().toLowerCase() !== "color") {
      continue;
    }

    const value = declaration
      .slice(separator + 1)
      .trim()
      .replace(/^['"]+|['"]+$/g, "");
    const normalized = normalizeColorValue(value);

    if (
      normalized &&
      !CSS_WIDE_COLOR_KEYWORDS.has(normalized.toLowerCase())
    ) {
      color = normalized;
    }
  }

  return color;
};

export const cleanPastedHtmlStyles = (html: string) =>
  html.replace(STYLE_ATTR_RE, (_match, quote: string, style: string) => {
    const color = extractTextColor(style);
    return color ? ` style=${quote}color: ${color}${quote}` : "";
  });

export const CleanStyles = Extension.create({
  name: "cleanStyles",
  priority: 80,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("cleanStyles"),
        props: {
          transformPastedHTML(html) {
            return cleanPastedHtmlStyles(html);
          },
        },
      }),
    ];
  },
});
