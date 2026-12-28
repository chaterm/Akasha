import { Kbd } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { findSlashMenuItem } from "@/features/editor/components/slash-menu/menu-items";
import { isGenerativeAiEnabled } from "@/features/editor/utils/is-generative-ai-enabled";
import classes from "./empty-page-hint.module.css";

const EXAMPLE_GROUPS = [
  {
    label: "Writing",
    shortcuts: ["ai", "h1", "h2", "h3", "todo", "ul", "ol", "date"],
  },
  {
    label: "Content blocks",
    shortcuts: [
      "quote",
      "code",
      "callout",
      "toggle",
      "mathblock",
      "hr",
      "toc",
      "col2",
    ],
  },
  {
    label: "Media and files",
    shortcuts: ["image", "video", "audio", "pdf", "file", "files"],
  },
  {
    label: "Data and diagrams",
    shortcuts: ["table", "database", "subpages", "mermaid", "excalidraw"],
  },
];

export function EmptyPageHint() {
  const { t } = useTranslation();
  const aiEnabled = isGenerativeAiEnabled();
  const groups = EXAMPLE_GROUPS.map((group) => ({
    label: group.label,
    items: group.shortcuts
      .filter((shortcut) => shortcut !== "ai" || aiEnabled)
      .map(findSlashMenuItem)
      .filter(Boolean),
  }));

  return (
    <div className={classes.hint} aria-hidden="true">
      <dl className={classes.groups}>
        {groups.map((group) => (
          <div key={group.label} className={classes.group}>
            <dt className={classes.groupLabel}>{t(group.label)}</dt>
            <dd className={classes.list}>
              {group.items.map((item) => (
                <span key={item.shortcut} className={classes.item}>
                  <Kbd size="xs">/{item.shortcut}</Kbd>
                  <span>{t(item.title)}</span>
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
