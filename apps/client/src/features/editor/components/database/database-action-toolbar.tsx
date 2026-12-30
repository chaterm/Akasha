import {
  useEffect,
  useMemo,
  useRef,
  type MouseEvent,
  type ReactNode,
} from "react";
import { autoUpdate, shift, useFloating } from "@floating-ui/react";
import {
  createToolbarVirtualElement,
  mainContentElement,
} from "@/features/editor/components/common/floating-toolbar-position";
import classes from "./database.module.css";

export function DatabaseFloatingBar({
  anchor,
  label,
  children,
}: {
  anchor: HTMLElement | null;
  label: string;
  children: ReactNode;
}) {
  const floatingRef = useRef<HTMLDivElement | null>(null);
  const { refs, floatingStyles, update } = useFloating({
    open: !!anchor,
    strategy: "fixed",
    placement: "bottom",
    middleware: [
      shift({ padding: 8, mainAxis: false, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });

  const virtualReference = useMemo(() => {
    if (!anchor) return null;
    return {
      contextElement: anchor,
      ...createToolbarVirtualElement({
        anchor,
        getBottom: () => anchor.getBoundingClientRect().bottom,
        getToolbarHeight: () => floatingRef.current?.offsetHeight ?? 0,
      }),
    };
  }, [anchor]);

  useEffect(() => {
    if (virtualReference) refs.setReference(virtualReference);
  }, [virtualReference, refs]);

  useEffect(() => {
    if (!anchor || typeof ResizeObserver === "undefined") return;
    const container = mainContentElement(anchor);
    if (!container) return;
    const observer = new ResizeObserver(() => {
      update();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [anchor, update]);

  if (!anchor) return null;

  return (
    <div
      ref={(node) => {
        floatingRef.current = node;
        refs.setFloating(node);
      }}
      style={floatingStyles}
      className={classes.rowActionBar}
      role="toolbar"
      aria-label={label}
      onMouseDown={(event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}
