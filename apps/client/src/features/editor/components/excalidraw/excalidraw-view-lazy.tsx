import { lazy, Suspense } from "react";
import { NodeViewProps } from "@tiptap/react";
import { ErrorBoundary } from "react-error-boundary";

const ExcalidrawView = lazy(
  () => import("@/features/editor/components/excalidraw/excalidraw-view.tsx"),
);

export default function ExcalidrawViewLazy(props: NodeViewProps) {
  return (
    <ErrorBoundary
      resetKeys={[props.node.attrs.attachmentId, props.node.attrs.src]}
      fallback={
        <div contentEditable={false} role="alert">
          Excalidraw failed to load.
        </div>
      }
    >
      <Suspense fallback={null}>
        <ExcalidrawView {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
