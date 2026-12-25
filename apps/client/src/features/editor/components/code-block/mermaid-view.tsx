import { NodeViewProps } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  detectType,
  DiagramType,
  load,
  mount,
  Mounted,
  parse,
  registered,
} from "pele/lazy";
import classes from "./code-block.module.css";
import { useTranslation } from "react-i18next";
import { useIsEditable } from "@/features/editor/hooks/use-is-editable";

interface MermaidViewProps {
  props: NodeViewProps;
}

function MermaidViewContent({ props }: MermaidViewProps) {
  const { t } = useTranslation();
  const { node, editor } = props;
  const source = node.textContent;
  const containerRef = useRef<HTMLDivElement>(null);
  const diagramRef = useRef<Mounted | null>(null);
  const [settledType, setSettledType] = useState<DiagramType | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);
  const isEditable = useIsEditable(editor);

  const type = useMemo(() => {
    try {
      return detectType(source);
    } catch {
      return null;
    }
  }, [source]);

  const isTypeLoaded = !type || registered(type) || settledType === type;

  const isInvalid = useMemo(() => {
    if (!source || !isTypeLoaded) return false;
    try {
      parse(source);
      return false;
    } catch {
      return true;
    }
  }, [source, isTypeLoaded]);

  const zoom = useMemo(
    () =>
      !isEditable && {
        labels: {
          zoomIn: t("Zoom in"),
          zoomOut: t("Zoom out"),
          reset: t("Reset zoom"),
        },
      },
    [isEditable, t],
  );

  useEffect(() => {
    let cancelled = false;
    if (isTypeLoaded) return;
    const settle = () => {
      if (!cancelled) setSettledType(type);
    };
    load(type).then(settle, settle);

    return () => {
      cancelled = true;
    };
  }, [type, isTypeLoaded]);

  useEffect(() => {
    let cancelled = false;
    setRenderFailed(false);

    if (!source) {
      try {
        diagramRef.current?.destroy();
      } catch {
        // A failed diagram must not take down the containing editor.
      }
      diagramRef.current = null;
      containerRef.current?.replaceChildren();
      return;
    }
    if (!isTypeLoaded) return;

    try {
      if (diagramRef.current) {
        diagramRef.current.update(source, { zoom });
        return;
      }
      const container = containerRef.current;
      if (!container) return;
      diagramRef.current = mount(container, source, { zoom });
    } catch {
      try {
        diagramRef.current?.destroy();
      } catch {
        // Keep the original render failure isolated from the editor.
      }
      diagramRef.current = null;
      if (!cancelled) setRenderFailed(true);
    }

    return () => {
      cancelled = true;
    };
  }, [source, zoom, isTypeLoaded]);

  useEffect(
    () => () => {
      try {
        diagramRef.current?.destroy();
      } catch {
        // A failed diagram must not take down the containing editor.
      }
      diagramRef.current = null;
    },
    [],
  );

  const showReaderError = isInvalid && !isEditable;
  const showRenderError = renderFailed;

  return (
    <>
      <div
        ref={containerRef}
        className={classes.mermaid}
        contentEditable={false}
        hidden={showReaderError || showRenderError}
      />
      {(showReaderError || showRenderError) && (
        <div className={classes.error} contentEditable={false}>
          {showReaderError
            ? t("Invalid Mermaid diagram")
            : t("Mermaid diagram error:")}
        </div>
      )}
    </>
  );
}

export default function MermaidView({ props }: MermaidViewProps) {
  return <MermaidViewContent props={props} />;
}
