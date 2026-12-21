import { useComputedColorScheme } from "@mantine/core";
import type { ComponentPropsWithoutRef } from "react";

const wordmarkPaths = {
  dark: "/icons/akasha-wordmark-dark.png",
  light: "/icons/akasha-wordmark-light.png",
} as const;

type BrandLogoProps = Omit<ComponentPropsWithoutRef<"img">, "src">;

export function BrandLogo({ alt = "Akasha", ...props }: BrandLogoProps) {
  return <img src="/icons/akasha-brand-icon.png" alt={alt} {...props} />;
}

export function BrandWordmark({ alt = "Akasha", ...props }: BrandLogoProps) {
  const colorScheme = useComputedColorScheme();

  return <img src={wordmarkPaths[colorScheme]} alt={alt} {...props} />;
}
