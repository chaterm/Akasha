import {
  IconAlignCenter,
  IconAlignLeft,
  IconAlignRight,
  type Icon,
} from "@tabler/icons-react";

export type TextAlignValue = "left" | "center" | "right";

export interface TextAlignItem {
  value: TextAlignValue;
  label: string;
  shortLabel: string;
  icon: Icon;
}

export const TEXT_ALIGN_ITEMS: readonly TextAlignItem[] = [
  {
    value: "left",
    label: "Align left",
    shortLabel: "Left",
    icon: IconAlignLeft,
  },
  {
    value: "center",
    label: "Align center",
    shortLabel: "Center",
    icon: IconAlignCenter,
  },
  {
    value: "right",
    label: "Align right",
    shortLabel: "Right",
    icon: IconAlignRight,
  },
];

export function textAlignIcon(value: TextAlignValue | null): Icon {
  const item =
    TEXT_ALIGN_ITEMS.find((entry) => entry.value === value) ??
    TEXT_ALIGN_ITEMS[0];
  return item.icon;
}

export function isTextAlignValue(value: string): value is TextAlignValue {
  return TEXT_ALIGN_ITEMS.some((item) => item.value === value);
}
