import {
  forwardRef,
  useState,
  type MouseEventHandler,
  type ReactNode,
} from "react";
import { ActionIcon, Tooltip } from "@mantine/core";

export interface ToolbarIconButtonProps {
  label: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  onMouseEnter?: MouseEventHandler<HTMLButtonElement>;
  onMouseLeave?: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  color?: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl" | number;
  position?: "top" | "bottom";
  withinPortal?: boolean;
  withArrow?: boolean;
  tooltipDisabled?: boolean;
  children: ReactNode;
}

export const ToolbarIconButton = forwardRef<
  HTMLButtonElement,
  ToolbarIconButtonProps
>(function ToolbarIconButton(
  {
    label,
    onClick,
    onMouseEnter,
    onMouseLeave,
    disabled,
    color,
    size = "lg",
    position = "top",
    withinPortal = true,
    withArrow,
    tooltipDisabled,
    children,
  },
  ref,
) {
  const [tooltipOpened, setTooltipOpened] = useState(false);

  return (
    <Tooltip
      label={label}
      position={position}
      withinPortal={withinPortal}
      withArrow={withArrow}
      opened={tooltipOpened && !disabled && !tooltipDisabled}
    >
      <ActionIcon
        ref={ref}
        onMouseEnter={(event) => {
          setTooltipOpened(true);
          onMouseEnter?.(event);
        }}
        onMouseLeave={(event) => {
          setTooltipOpened(false);
          onMouseLeave?.(event);
        }}
        onClick={(event) => {
          setTooltipOpened(false);
          onClick?.(event);
        }}
        variant="subtle"
        color={color}
        size={size}
        aria-label={label}
        disabled={disabled}
      >
        {children}
      </ActionIcon>
    </Tooltip>
  );
});
