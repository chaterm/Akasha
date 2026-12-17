const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTIONAL = /^(?:rgb|rgba|hsl|hsla)\([0-9a-z%.,\s/+-]*\)$/i;
const KEYWORD = /^[a-z]+$/i;

export const normalizeColorValue = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  if (HEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  if (FUNCTIONAL.test(trimmed) || KEYWORD.test(trimmed)) {
    return trimmed;
  }

  return null;
};

export const isPresetHexColor = (value: unknown, presets: string[]) => {
  const normalized = normalizeColorValue(value);

  if (!normalized) {
    return false;
  }

  return presets.some((preset) => preset.toLowerCase() === normalized);
};
