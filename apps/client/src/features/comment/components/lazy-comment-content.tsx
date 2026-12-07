import { useEffect, useMemo, useRef, useState } from "react";
import CommentEditor from "@/features/comment/components/comment-editor";
import classes from "./comment.module.css";

// Pages migrated from Confluence can carry hundreds of comments. Mounting a
// TipTap editor for every comment body freezes the page for seconds, so the
// editor is mounted only once the comment scrolls near the viewport.
const ROOT_MARGIN = "600px 0px";
const MOUNT_DELAY_MS = 200;

function parseContent(content: unknown): any {
  if (typeof content !== "string") return content;
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

function blockTexts(content: unknown): string[] {
  const doc = parseContent(content);
  const blocks: string[] = [];
  const collect = (node: any): string => {
    if (!node || typeof node !== "object") return "";
    if (node.type === "text") return String(node.text ?? "");
    if (node.type === "hardBreak") return "\n";
    return Array.isArray(node.content)
      ? node.content.map(collect).join("")
      : "";
  };
  for (const block of Array.isArray(doc?.content) ? doc.content : []) {
    blocks.push(collect(block));
  }
  return blocks;
}

export function CommentContentPreview({ content }: { content: unknown }) {
  const blocks = useMemo(() => blockTexts(content), [content]);
  return (
    <div className={classes.commentEditor}>
      <div className={classes.ProseMirror}>
        <div className="ProseMirror">
          {blocks.map((text, index) => (
            <p key={index}>{text || " "}</p>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function LazyCommentContent({ content }: { content: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );

  useEffect(() => {
    if (visible || !ref.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const intersecting = entries[entries.length - 1]?.isIntersecting;
        clearTimeout(timer);
        // Skip comments that only fly past during smooth scrolling (e.g. when
        // jumping to a highlighted comment far down the list).
        if (intersecting)
          timer = setTimeout(() => setVisible(true), MOUNT_DELAY_MS);
      },
      { rootMargin: ROOT_MARGIN },
    );
    observer.observe(ref.current);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [visible]);

  return (
    <div ref={ref}>
      {visible ? (
        <CommentEditor defaultContent={content} editable={false} />
      ) : (
        <CommentContentPreview content={content} />
      )}
    </div>
  );
}
