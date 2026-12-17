const RGB = /^rgba?\(([^)]+)\)$/i;

const toHex = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0");

const serializeThroughCssom = (value: string) => {
  const probe = document.createElement("span");
  probe.style.color = value;

  const inline = probe.style.color;

  if (!inline) {
    return null;
  }

  if (RGB.test(inline)) {
    return inline;
  }

  probe.style.display = "none";
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();

  return computed || null;
};

export const parseCssColor = (input: string): string | null => {
  const value = input.trim();

  if (!value || /[;{}]/.test(value) || /var\(/i.test(value)) {
    return null;
  }

  const serialized = serializeThroughCssom(value);
  const match = serialized ? RGB.exec(serialized) : null;

  if (!match) {
    return null;
  }

  const parts = match[1]
    .split(/[,/\s]+/)
    .filter(Boolean)
    .map((part) =>
      part.endsWith("%") ? Number(part.slice(0, -1)) / 100 : Number(part),
    );

  if (parts.length < 3 || parts.slice(0, 3).some((part) => Number.isNaN(part))) {
    return null;
  }

  return `#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`;
};
