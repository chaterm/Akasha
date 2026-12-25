import { lazy, Suspense } from "react";
import { EditorMenuProps } from "@/features/editor/components/table/types/types.ts";
import { ErrorBoundary } from "react-error-boundary";

const ExcalidrawMenu = lazy(
  () => import("@/features/editor/components/excalidraw/excalidraw-menu.tsx"),
);

export default function ExcalidrawMenuLazy(props: EditorMenuProps) {
  return (
    <ErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <ExcalidrawMenu {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
