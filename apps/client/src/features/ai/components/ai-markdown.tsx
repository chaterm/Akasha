import DOMPurify from "dompurify";
import { markdownToHtml } from "@docmost/editor-ext";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { load, mount, Mounted, parse, registered, detectType } from "pele/lazy";

type MarkdownSegment =
  | { type: "html"; html: string }
  | { type: "mermaid"; code: string };

const defaultSanitize = (html: string): string => DOMPurify.sanitize(html);

const MERMAID_STYLE = { overflowX: "auto", maxWidth: "100%" } as const;

const MermaidDiagram = memo(({ code }: { code: string }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const diagramRef = useRef<Mounted | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setReady(false);

    let type: ReturnType<typeof detectType> | null = null;
    try {
      type = detectType(code);
    } catch {
      setFailed(true);
      return;
    }

    if (!type || registered(type)) {
      if (!cancelled) setReady(true);
      return;
    }

    const settle = () => {
      if (!cancelled) setReady(true);
    };
    load(type).then(settle, settle);

    return () => {
      cancelled = true;
    };
  }, [code]);

  useEffect(() => {
    if (!ready || failed) return;

    try {
      parse(code);
    } catch {
      try {
        diagramRef.current?.destroy();
      } catch {
        // Keep diagram failures local to this answer block.
      }
      diagramRef.current = null;
      setFailed(true);
      return;
    }

    try {
      if (diagramRef.current) {
        diagramRef.current.update(code);
        return;
      }
      const container = containerRef.current;
      if (!container) return;
      diagramRef.current = mount(container, code);
    } catch {
      try {
        diagramRef.current?.destroy();
      } catch {
        // Keep diagram failures local to this answer block.
      }
      diagramRef.current = null;
      setFailed(true);
    }
  }, [code, ready, failed]);

  useEffect(
    () => () => {
      try {
        diagramRef.current?.destroy();
      } catch {
        // Keep diagram failures local to this answer block.
      }
      diagramRef.current = null;
    },
    [],
  );

  if (failed) {
    return (
      <pre>
        <code>{code}</code>
      </pre>
    );
  }

  return <div ref={containerRef} style={MERMAID_STYLE} />;
});

MermaidDiagram.displayName = "MermaidDiagram";

function splitMermaidBlocks(html: string): MarkdownSegment[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const segments: MarkdownSegment[] = [];
  let buffer = "";

  const flushBuffer = () => {
    if (!buffer) return;
    segments.push({ type: "html", html: buffer });
    buffer = "";
  };

  doc.body.childNodes.forEach((node) => {
    const element = node.nodeType === 1 ? (node as HTMLElement) : null;
    const codeBlock =
      element?.tagName === "PRE"
        ? element.querySelector("code.language-mermaid")
        : null;

    if (codeBlock) {
      flushBuffer();
      const source = codeBlock.textContent?.trim();
      if (source) segments.push({ type: "mermaid", code: source });
      return;
    }

    buffer += element ? element.outerHTML : (node.textContent ?? "");
  });

  flushBuffer();
  return segments;
}

interface AiMarkdownProps {
  content: string;
  sanitize?: (html: string) => string;
  isStreaming?: boolean;
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void;
}

function AiMarkdown({
  content,
  sanitize = defaultSanitize,
  isStreaming = false,
  onClick,
}: AiMarkdownProps) {
  const html = useMemo(
    () => sanitize(markdownToHtml(content) as string),
    [content, sanitize],
  );

  const segments = useMemo(
    () => (isStreaming ? null : splitMermaidBlocks(html)),
    [html, isStreaming],
  );

  const hasMermaid = segments?.some((segment) => segment.type === "mermaid");

  if (!segments || !hasMermaid) {
    return <div onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
  }

  return (
    <div onClick={onClick}>
      {segments.map((segment, index) =>
        segment.type === "mermaid" ? (
          <ErrorBoundary
            key={`mermaid-${index}`}
            resetKeys={[segment.code]}
            fallback={
              <pre>
                <code>{segment.code}</code>
              </pre>
            }
          >
            <MermaidDiagram code={segment.code} />
          </ErrorBoundary>
        ) : (
          <div
            key={`html-${index}`}
            style={{ display: "contents" }}
            dangerouslySetInnerHTML={{ __html: segment.html }}
          />
        ),
      )}
    </div>
  );
}

export { AiMarkdown };
