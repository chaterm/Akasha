import React, { Dispatch, FC, SetStateAction, useState } from "react";
import {
  IconArrowLeft,
  IconCheck,
  IconChevronDown,
  IconPalette,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Button,
  ColorPicker,
  Group,
  Popover,
  rem,
  Text,
  TextInput,
  Tooltip,
  SimpleGrid,
  Box,
  Stack,
} from "@mantine/core";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import { useAtom } from "jotai";
import clsx from "clsx";
import { normalizeColorValue } from "@docmost/editor-ext";
import { parseCssColor } from "@/features/editor/utils/parse-color";
import {
  addRecentColor,
  recentHighlightColorsAtom,
  recentTextColorsAtom,
} from "@/features/editor/atoms/recent-colors-atom";
import classes from "./bubble-menu.module.css";

export interface BubbleColorMenuItem {
  name: string;
  color: string;
}

interface ColorSelectorProps {
  editor: Editor | null;
  isOpen: boolean;
  setIsOpen: Dispatch<SetStateAction<boolean>>;
}

const TEXT_COLORS: BubbleColorMenuItem[] = [
  {
    name: "Default",
    color: "",
  },
  {
    name: "Blue",
    color: "#2563EB",
  },
  {
    name: "Green",
    color: "#008A00",
  },
  {
    name: "Purple",
    color: "#9333EA",
  },
  {
    name: "Red",
    color: "#E00000",
  },
  {
    name: "Yellow",
    color: "#EAB308",
  },
  {
    name: "Orange",
    color: "#FFA500",
  },
  {
    name: "Pink",
    color: "#BA4081",
  },
  {
    name: "Gray",
    color: "#A8A29E",
  },
  {
    name: "Brown",
    color: "#92400E",
  },
];

const HIGHLIGHT_COLORS: BubbleColorMenuItem[] = [
  {
    name: "Default",
    color: "",
  },
  {
    name: "Blue",
    color: "#98d8f2",
  },
  {
    name: "Green",
    color: "#7edb6c",
  },
  {
    name: "Purple",
    color: "#e0d6ed",
  },
  {
    name: "Red",
    color: "#ffc6c2",
  },
  {
    name: "Yellow",
    color: "#faf594",
  },
  {
    name: "Orange",
    color: "#f5c8a9",
  },
  {
    name: "Pink",
    color: "#f5cfe0",
  },
  {
    name: "Gray",
    color: "#dfdfd7",
  },
  {
    name: "Brown",
    color: "#d7c4b7",
  },
];

const COLOR_GRID_COLS = 5;

const normalize = (value: unknown) =>
  (normalizeColorValue(value) ?? "").toString();

type ColorMarkName = "textStyle" | "highlight";

/**
 * Collects every distinct color the selection carries for one mark type.
 *
 * `editor.getAttributes` reports only the first mark it finds, which makes a
 * selection spanning several colors look like a uniform one. A mark-less node
 * is recorded as `""` so "no color anywhere" stays distinguishable from
 * "several colors".
 */
function readSelectionColors(editor: Editor, markName: ColorMarkName) {
  const { state } = editor;
  const type = state.schema.marks[markName];
  const colors = new Set<string>();

  if (!type) {
    return colors;
  }

  const { selection, doc, storedMarks } = state;

  if (selection.empty) {
    const marks = storedMarks ?? selection.$head.marks();
    colors.add(
      normalize(marks.find((mark) => mark.type === type)?.attrs.color),
    );
    return colors;
  }

  selection.ranges.forEach(({ $from, $to }) => {
    doc.nodesBetween($from.pos, $to.pos, (node) => {
      if (!node.isText) {
        return;
      }

      colors.add(
        normalize(node.marks.find((mark) => mark.type === type)?.attrs.color),
      );
    });
  });

  return colors;
}

function focusSwatch(grid: "text" | "highlight", index: number) {
  const el = document.querySelector<HTMLElement>(
    `[data-color-grid="${grid}"][data-color-index="${index}"]`,
  );
  el?.focus();
}

interface GridSizes {
  text: number;
  highlight: number;
}

function handleColorKeyNav(
  e: React.KeyboardEvent<HTMLDivElement>,
  index: number,
  grid: "text" | "highlight",
  sizes: GridSizes,
) {
  const cols = COLOR_GRID_COLS;
  const total = sizes[grid];
  const col = index % cols;

  if (e.key === "ArrowRight") {
    e.preventDefault();
    if (index < total - 1) focusSwatch(grid, index + 1);
    return;
  }
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (index > 0) focusSwatch(grid, index - 1);
    return;
  }
  if (e.key === "ArrowDown") {
    e.preventDefault();
    const next = index + cols;
    if (next < total) {
      focusSwatch(grid, next);
    } else if (grid === "text") {
      focusSwatch("highlight", Math.min(col, sizes.highlight - 1));
    } else if (grid === "highlight") {
      document
        .querySelector<HTMLElement>('[data-color-grid="remove"]')
        ?.focus();
    }
    return;
  }
  if (e.key === "ArrowUp") {
    e.preventDefault();
    const prev = index - cols;
    if (prev >= 0) {
      focusSwatch(grid, prev);
    } else if (grid === "highlight") {
      const lastRowStart = Math.floor((sizes.text - 1) / cols) * cols;
      focusSwatch("text", Math.min(lastRowStart + col, sizes.text - 1));
    }
    return;
  }
}

const swatchStyle = (
  grid: "text" | "highlight",
  color: string,
  active: boolean,
): React.CSSProperties => ({
  width: rem(28),
  height: rem(28),
  borderRadius: grid === "text" ? rem(6) : rem(4),
  border: active
    ? "2px solid var(--mantine-color-gray-8)"
    : "1px solid var(--mantine-color-gray-4)",
  cursor: "pointer",
  position: "relative",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: rem(16),
  fontWeight: 600,
  ...(grid === "text"
    ? { color: color || "var(--mantine-color-gray-8)" }
    : {
        backgroundColor: color || "var(--mantine-color-gray-2)",
        color: "var(--mantine-color-gray-8)",
      }),
});

interface ColorSwatchProps {
  grid: "text" | "highlight";
  index: number;
  color: string;
  label: string;
  ariaLabel?: string;
  active: boolean;
  autofocus?: boolean;
  recent?: boolean;
  onSelect: () => void;
  onKeyNav: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}

const ColorSwatch: FC<ColorSwatchProps> = ({
  grid,
  index,
  color,
  label,
  ariaLabel,
  active,
  autofocus,
  recent,
  onSelect,
  onKeyNav,
}) => (
  <Tooltip label={label} withArrow>
    <Box
      role="button"
      tabIndex={0}
      data-autofocus={autofocus ? true : undefined}
      data-color-grid={grid}
      data-color-index={index}
      data-recent-color={recent ? color : undefined}
      className={classes.colorSwatch}
      aria-label={ariaLabel ?? label}
      aria-pressed={active}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
          return;
        }
        onKeyNav(e);
      }}
      style={swatchStyle(grid, color, active)}
    >
      {grid === "highlight" && active ? (
        <IconCheck size={16} color="var(--mantine-color-green-7)" />
      ) : (
        "A"
      )}
    </Box>
  </Tooltip>
);

interface MoreColorsSwatchProps {
  grid: "text" | "highlight";
  index: number;
  label: string;
  onSelect: () => void;
  onKeyNav: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}

const MoreColorsSwatch: FC<MoreColorsSwatchProps> = ({
  grid,
  index,
  label,
  onSelect,
  onKeyNav,
}) => (
  <Tooltip label={label} withArrow>
    <Box
      role="button"
      tabIndex={0}
      data-color-grid={grid}
      data-color-index={index}
      className={classes.colorSwatch}
      aria-label={label}
      aria-haspopup="dialog"
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
          return;
        }
        onKeyNav(e);
      }}
      style={{
        width: rem(28),
        height: rem(28),
        borderRadius: grid === "text" ? rem(6) : rem(4),
        border: "1px solid var(--mantine-color-gray-4)",
        backgroundColor:
          grid === "highlight" ? "var(--mantine-color-gray-1)" : undefined,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "var(--mantine-color-gray-8)",
      }}
    >
      <IconPalette size={17} />
    </Box>
  </Tooltip>
);

export const ColorSelector: FC<ColorSelectorProps> = ({
  editor,
  isOpen,
  setIsOpen,
}) => {
  const { t } = useTranslation();
  const [trapFocus, setTrapFocus] = useState(false);
  const [picker, setPicker] = useState<"text" | "highlight" | null>(null);
  const [draft, setDraft] = useState("#2563EB");
  const [recentText, setRecentText] = useAtom(recentTextColorsAtom);
  const [recentHighlight, setRecentHighlight] = useAtom(
    recentHighlightColorsAtom,
  );

  const closePanel = () => {
    setPicker(null);
    setIsOpen(false);
  };

  const openPicker = (target: "text" | "highlight", current: string) => {
    setDraft(current || (target === "text" ? "#2563EB" : "#98D8F2"));
    setPicker(target);
  };

  const togglePanel = (event: React.MouseEvent<HTMLButtonElement>) => {
    const nextOpen = !isOpen;
    const fromPointer = event.detail !== 0;
    setTrapFocus(nextOpen && !fromPointer);
    setPicker(null);
    setIsOpen(nextOpen);
  };

  const editorState = useEditorState({
    editor,
    selector: (ctx) => {
      if (!ctx.editor || ctx.editor.isDestroyed) {
        return null;
      }

      return {
        textColors: readSelectionColors(ctx.editor, "textStyle"),
        highlightColors: readSelectionColors(ctx.editor, "highlight"),
      };
    },
  });

  if (!editor || editor.isDestroyed || !editorState) {
    return null;
  }

  const { textColors, highlightColors } = editorState;

  // More than one distinct color means no single swatch describes the whole
  // selection, so nothing may be marked active.
  const isTextMixed = textColors.size > 1;
  const isHighlightMixed = highlightColors.size > 1;

  const textColor = isTextMixed ? "" : ([...textColors][0] ?? "");
  const highlightColor = isHighlightMixed
    ? ""
    : ([...highlightColors][0] ?? "");

  const isTextActive = (color: string) =>
    !isTextMixed && normalize(color) === textColor;
  const isHighlightActive = (color: string) =>
    !isHighlightMixed && normalize(color) === highlightColor;

  // Recents hold custom colors only, so anything matching a built-in preset is
  // dropped — including entries already in localStorage from earlier versions.
  const isBuiltInText = (color: string) =>
    TEXT_COLORS.some((preset) => normalize(preset.color) === color);
  const isBuiltInHighlight = (color: string) =>
    HIGHLIGHT_COLORS.some((preset) => normalize(preset.color) === color);

  const customText = recentText.filter((color) => !isBuiltInText(color));
  const customHighlight = recentHighlight.filter(
    (color) => !isBuiltInHighlight(color),
  );

  const gridSizes: GridSizes = {
    text: TEXT_COLORS.length + customText.length + 1,
    highlight: HIGHLIGHT_COLORS.length + customHighlight.length + 1,
  };

  const recentHeading = (
    <>
      <Box
        style={{
          gridColumn: "1 / -1",
          height: 1,
          backgroundColor: "var(--mantine-color-gray-2)",
        }}
      />
      <Text
        size="xs"
        fw={600}
        c="dimmed"
        style={{ gridColumn: "1 / -1", lineHeight: 1.2 }}
      >
        {t("Custom colors")}
      </Text>
    </>
  );

  const draftColor = parseCssColor(draft);
  const portalTarget = (() => {
    if (!editor || editor.isDestroyed) return undefined;
    try {
      return editor.view.dom.parentElement ?? undefined;
    } catch {
      return undefined;
    }
  })();

  const applyCustomColor = () => {
    const color = draftColor;

    if (!color) {
      return;
    }

    setDraft(color);

    if (picker === "text") {
      editor.chain().focus().setColor(color).run();
      if (!isBuiltInText(color)) {
        setRecentText(addRecentColor(recentText, color));
      }
    } else {
      editor
        .chain()
        .focus()
        .toggleMark("highlight", { color, colorName: null })
        .run();
      if (!isBuiltInHighlight(color)) {
        setRecentHighlight(addRecentColor(recentHighlight, color));
      }
    }

    closePanel();
  };

  const applyTextColor = (color: string) => {
    const chain = editor.chain().focus();
    (color ? chain.setColor(color) : chain.unsetColor()).run();
    closePanel();
  };

  const applyHighlightColor = (color: string, colorName: string | null) => {
    const chain = editor.chain().focus();
    (color
      ? chain.toggleMark("highlight", { color, colorName })
      : chain.unsetHighlight()
    ).run();
    closePanel();
  };

  const textPresets = TEXT_COLORS.map(({ name, color }, index) => ({
    key: name,
    index,
    color,
    label: t(name),
    active: isTextActive(color),
    autofocus: trapFocus && index === 0,
    apply: () => applyTextColor(color),
  }));

  const textRecents = customText.map((color, offset) => ({
    key: color,
    index: TEXT_COLORS.length + offset,
    color,
    label: color.toUpperCase(),
    ariaLabel: color,
    active: isTextActive(color),
    recent: true,
    apply: () => {
      editor.chain().focus().setColor(color).run();
      setRecentText(addRecentColor(recentText, color));
      closePanel();
    },
  }));

  const highlightPresets = HIGHLIGHT_COLORS.map(({ name, color }, index) => ({
    key: name,
    index,
    color,
    label: t(name),
    active: isHighlightActive(color),
    apply: () => applyHighlightColor(color, name.toLowerCase()),
  }));

  const highlightRecents = customHighlight.map((color, offset) => ({
    key: color,
    index: HIGHLIGHT_COLORS.length + offset,
    color,
    label: color.toUpperCase(),
    ariaLabel: color,
    active: isHighlightActive(color),
    recent: true,
    apply: () => {
      editor
        .chain()
        .focus()
        .toggleMark("highlight", { color, colorName: null })
        .run();
      setRecentHighlight(addRecentColor(recentHighlight, color));
      closePanel();
    },
  }));

  return (
    <Popover
      width={220}
      opened={isOpen}
      onChange={setIsOpen}
      trapFocus={trapFocus}
      withArrow
      portalProps={{ target: portalTarget }}
    >
      <Popover.Target>
        <Tooltip label={t("Text color")} withArrow withinPortal={false}>
          <Button
            variant="default"
            radius="0"
            rightSection={<IconChevronDown size={16} />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={togglePanel}
            data-has-text-color={textColor ? "true" : undefined}
            data-has-highlight={highlightColor ? "true" : undefined}
            data-mixed={isTextMixed || isHighlightMixed ? "true" : undefined}
            className={clsx(["color-selector-trigger", classes.buttonRoot])}
            style={
              {
                fontWeight: 500,
                fontSize: rem(16),
                "--trigger-text-color": textColor || undefined,
                "--trigger-highlight-color": highlightColor || undefined,
              } as React.CSSProperties
            }
            aria-label={t("Text color")}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
          >
            <span className="color-selector-letter">A</span>
          </Button>
        </Tooltip>
      </Popover.Target>

      <Popover.Dropdown
        onMouseDown={(e) => {
          // Keep the editor selection when clicking swatches/buttons, but let
          // the color input receive its native mouse focus so it can be typed in.
          if (!(e.target as HTMLElement).closest("input, textarea")) {
            e.preventDefault();
          }
        }}
      >
        {picker ? (
          <Stack gap="xs" p="2px">
            <Group gap="xs" wrap="nowrap">
              <ActionIcon
                variant="subtle"
                size="sm"
                aria-label={t("Back")}
                data-autofocus={trapFocus ? true : undefined}
                onClick={() => setPicker(null)}
              >
                <IconArrowLeft size={16} />
              </ActionIcon>
              <Text size="sm" fw={600}>
                {picker === "text" ? t("Text color") : t("Highlight color")}
              </Text>
            </Group>

            <ColorPicker
              format="hex"
              value={draftColor ?? draft}
              onChange={setDraft}
              fullWidth
              swatches={[]}
            />

            <TextInput
              size="xs"
              value={draft}
              spellCheck={false}
              aria-label={t("Color value")}
              placeholder="#0F766E · rgb(15 118 110) · teal"
              error={!!draft.trim() && !draftColor}
              onChange={(event) => setDraft(event.currentTarget.value)}
              onBlur={() => draftColor && setDraft(draftColor)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyCustomColor();
                }
              }}
              leftSection={
                <Box
                  style={{
                    width: rem(14),
                    height: rem(14),
                    borderRadius: rem(3),
                    border: "1px solid var(--mantine-color-gray-4)",
                    backgroundColor: draftColor || "transparent",
                  }}
                />
              }
            />

            <Box
              style={{
                borderRadius: "var(--mantine-radius-sm)",
                backgroundColor: "var(--mantine-color-default-hover)",
                padding: "8px 10px",
              }}
            >
              <Text size="xs" c="dimmed" component="span">
                {t("Preview")}
              </Text>{" "}
              <Text
                size="sm"
                fw={600}
                component="span"
                style={
                  picker === "text"
                    ? { color: draftColor || undefined }
                    : {
                        backgroundColor: draftColor || undefined,
                        color: "inherit",
                      }
                }
              >
                {t("Sample text")}
              </Text>
            </Box>

            <Button
              size="xs"
              fullWidth
              disabled={!draftColor}
              onClick={applyCustomColor}
            >
              {t("Apply")}
            </Button>
          </Stack>
        ) : (
          <Stack gap="md" p="2px">
            <Box>
              <Group justify="space-between" align="baseline" gap="xs" mb="xs">
                <Text size="sm" fw={600}>
                  {t("Text color")}
                </Text>
                {isTextMixed ? (
                  <Text size="10px" c="dimmed">
                    {t("Mixed")}
                  </Text>
                ) : (
                  textColor && (
                    <Text size="10px" c="dimmed" ff="monospace">
                      {textColor.toUpperCase()}
                    </Text>
                  )
                )}
              </Group>
              <SimpleGrid cols={COLOR_GRID_COLS} spacing="xs">
                {textPresets.map(({ apply, key, ...swatch }) => (
                  <ColorSwatch
                    key={key}
                    grid="text"
                    {...swatch}
                    onSelect={apply}
                    onKeyNav={(e) =>
                      handleColorKeyNav(e, swatch.index, "text", gridSizes)
                    }
                  />
                ))}

                {textRecents.length > 0 && recentHeading}

                {textRecents.map(({ apply, key, ...swatch }) => (
                  <ColorSwatch
                    key={key}
                    grid="text"
                    {...swatch}
                    onSelect={apply}
                    onKeyNav={(e) =>
                      handleColorKeyNav(e, swatch.index, "text", gridSizes)
                    }
                  />
                ))}

                <MoreColorsSwatch
                  grid="text"
                  index={TEXT_COLORS.length + customText.length}
                  label={t("More colors")}
                  onSelect={() => openPicker("text", textColor)}
                  onKeyNav={(e) =>
                    handleColorKeyNav(
                      e,
                      TEXT_COLORS.length + customText.length,
                      "text",
                      gridSizes,
                    )
                  }
                />
              </SimpleGrid>
            </Box>

            <Box>
              <Group justify="space-between" align="baseline" gap="xs" mb="xs">
                <Text size="sm" fw={600}>
                  {t("Highlight color")}
                </Text>
                {isHighlightMixed ? (
                  <Text size="10px" c="dimmed">
                    {t("Mixed")}
                  </Text>
                ) : (
                  highlightColor && (
                    <Text size="10px" c="dimmed" ff="monospace">
                      {highlightColor.toUpperCase()}
                    </Text>
                  )
                )}
              </Group>
              <SimpleGrid cols={COLOR_GRID_COLS} spacing="xs">
                {highlightPresets.map(({ apply, key, ...swatch }) => (
                  <ColorSwatch
                    key={key}
                    grid="highlight"
                    {...swatch}
                    onSelect={apply}
                    onKeyNav={(e) =>
                      handleColorKeyNav(e, swatch.index, "highlight", gridSizes)
                    }
                  />
                ))}

                {highlightRecents.length > 0 && recentHeading}

                {highlightRecents.map(({ apply, key, ...swatch }) => (
                  <ColorSwatch
                    key={key}
                    grid="highlight"
                    {...swatch}
                    onSelect={apply}
                    onKeyNav={(e) =>
                      handleColorKeyNav(e, swatch.index, "highlight", gridSizes)
                    }
                  />
                ))}

                <MoreColorsSwatch
                  grid="highlight"
                  index={HIGHLIGHT_COLORS.length + customHighlight.length}
                  label={t("More colors")}
                  onSelect={() => openPicker("highlight", highlightColor)}
                  onKeyNav={(e) =>
                    handleColorKeyNav(
                      e,
                      HIGHLIGHT_COLORS.length + customHighlight.length,
                      "highlight",
                      gridSizes,
                    )
                  }
                />
              </SimpleGrid>
            </Box>

            <Button
              variant="default"
              fullWidth
              data-color-grid="remove"
              className={classes.removeColor}
              onClick={() => {
                editor.chain().focus().unsetColor().unsetHighlight().run();
                closePanel();
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  const lastRowStart =
                    Math.floor((gridSizes.highlight - 1) / COLOR_GRID_COLS) *
                    COLOR_GRID_COLS;
                  focusSwatch("highlight", lastRowStart);
                }
              }}
            >
              {t("Remove color")}
            </Button>
          </Stack>
        )}
      </Popover.Dropdown>
    </Popover>
  );
};
