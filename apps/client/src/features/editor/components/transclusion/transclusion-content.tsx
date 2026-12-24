import { EditorProvider } from "@tiptap/react";
import { useContext, useMemo } from "react";
import {
  mainExtensions,
  mainExtensionsWithoutImagePreview,
} from "@/features/editor/extensions/extensions";
import { ImagePreviewEnabledContext } from "@/features/editor/components/common/lightbox-view";
import { UniqueID, ADDRESSABLE_NODE_TYPES } from "@docmost/editor-ext";

type Props = {
  content: unknown;
};

export default function TransclusionContent({ content }: Props) {
  const imagePreviewEnabled = useContext(ImagePreviewEnabledContext);
  const extensions = useMemo(() => {
    const source = imagePreviewEnabled
      ? mainExtensions
      : mainExtensionsWithoutImagePreview;
    const filtered = source.filter(
      (e: any) => e.name !== "uniqueID" && e.name !== "globalDragHandle",
    );
    return [
      ...filtered,
      UniqueID.configure({
        types: [...ADDRESSABLE_NODE_TYPES],
        updateDocument: false,
      }),
    ];
  }, [imagePreviewEnabled]);

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div
      onMouseDown={stop}
      onClick={stop}
      onDragStart={stop}
      onDragOver={stop}
      onDrop={stop}
    >
      <EditorProvider
        editable={false}
        immediatelyRender={true}
        extensions={extensions}
        content={content as any}
      />
    </div>
  );
}
