import type { Node as PMNode } from "@tiptap/pm/model";
import Lightbox, { type Slide } from "yet-another-react-lightbox";
import { useAtom } from "jotai";
import { useLocation } from "react-router-dom";
import {
  lightboxRequestAtom,
  type LightboxRequest,
} from "@/features/editor/atoms/editor-atoms";
import { getFileUrl } from "@/lib/config.ts";
import "yet-another-react-lightbox/styles.css";
import Download from "yet-another-react-lightbox/plugins/download";
import Fullscreen from "yet-another-react-lightbox/plugins/fullscreen";
import Video from "yet-another-react-lightbox/plugins/video";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import i18n from "@/i18n.ts";
import { useTranslation } from "react-i18next";

export const ImagePreviewEnabledContext = createContext(true);

function getVideoMimeType(src: string) {
  const extension = src.split(/[?#]/, 1)[0].split(".").pop()?.toLowerCase();

  switch (extension) {
    case "webm":
      return "video/webm";
    case "ogv":
      return "video/ogg";
    case "mov":
      return "video/quicktime";
    case "m4v":
      return "video/x-m4v";
    default:
      return "video/mp4";
  }
}

function getFilename(src: string) {
  const filename = src.split(/[?#]/, 1)[0].split("/").pop();
  if (!filename) return i18n.t("Media");

  try {
    return decodeURIComponent(filename);
  } catch {
    return filename;
  }
}

function getMedia(rawSrc: string, type?: string, alt?: string): Slide {
  const src = getFileUrl(rawSrc);
  const filename = getFilename(rawSrc);

  if (type === "video") {
    return {
      type: "video",
      sources: [{ src, type: getVideoMimeType(rawSrc) }],
      download: { url: src, filename },
    };
  } else {
    return {
      type: "image",
      src,
      alt: alt || undefined,
      download: { url: src, filename },
    };
  }
}

const LIGHTBOX_NODE_TYPES: Record<string, "image" | "video"> = {
  image: "image",
  video: "video",
  drawio: "image",
  excalidraw: "image",
};

const CLICK_TO_EXPAND_NODE_TYPES = new Set(["drawio", "excalidraw"]);

export function getLightboxClickRequest(
  editor: LightboxRequest["editor"] | null,
  node: PMNode,
  pos: number,
): LightboxRequest | null {
  if (!editor || !CLICK_TO_EXPAND_NODE_TYPES.has(node.type.name)) return null;

  const src = typeof node.attrs.src === "string" ? node.attrs.src : "";
  if (!src) return null;

  return { editor, src, type: "image", alt: node.attrs.alt, pos };
}

function getPageMedia(request: LightboxRequest) {
  const { editor, src, type, pos } = request;
  const selectedSrc = getFileUrl(src);
  const slides: Slide[] = [];
  let positionIndex = -1;
  let sourceIndex = -1;

  editor.state.doc.descendants((node, nodePos) => {
    const mediaType = LIGHTBOX_NODE_TYPES[node.type.name];
    if (!mediaType) return;

    const rawSrc = typeof node.attrs.src === "string" ? node.attrs.src : "";
    if (!rawSrc) return;

    const slide = getMedia(rawSrc, mediaType, node.attrs.alt);
    const matches =
      mediaType === type &&
      ("sources" in slide
        ? slide.sources.some((source) => source.src === selectedSrc)
        : "src" in slide && slide.src === selectedSrc);
    if (matches) {
      if (sourceIndex === -1) sourceIndex = slides.length;
      if (nodePos === pos) positionIndex = slides.length;
    }
    slides.push(slide);
  });

  const index = positionIndex >= 0 ? positionIndex : sourceIndex;
  return index >= 0 ? { slides, index } : null;
}

export default function LightboxView() {
  const [request, setRequest] = useAtom(lightboxRequestAtom);
  const { pathname } = useLocation();
  const previous = useRef({ pathname, request });
  const close = useCallback(
    () => setRequest((current) => (current === request ? null : current)),
    [request, setRequest],
  );

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { pathname, request };
    if (!request) return;
    const { editor } = request;
    if (editor.isDestroyed || (last.pathname !== pathname && last.request === request)) {
      close();
      return;
    }

    editor.on("destroy", close);
    return () => {
      editor.off("destroy", close);
    };
  }, [pathname, request, close]);

  if (!request || request.editor.isDestroyed) return null;

  return <MediaLightbox request={request} onClose={close} />;
}

function MediaLightbox({
  request,
  onClose,
}: {
  request: LightboxRequest;
  onClose: () => void;
}) {
  const { i18n: i18nInstance } = useTranslation();
  const { src, type, alt } = request;

  const fallbackSlides = useMemo(
    () => [getMedia(src, type, alt)],
    [src, type, alt, i18nInstance.language],
  );

  const [loadedMedia, setLoadedMedia] = useState<{
    request: LightboxRequest;
    slides: Slide[];
    index: number;
  } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (request.editor.isDestroyed) return;
      const media = getPageMedia(request);
      setLoadedMedia(media ? { request, ...media } : null);
    });

    return () => cancelAnimationFrame(frame);
  }, [request, i18nInstance.language]);

  const media = loadedMedia?.request === request ? loadedMedia : null;

  return (
    <Lightbox
      open
      close={onClose}
      index={media?.index ?? 0}
      slides={media?.slides ?? fallbackSlides}
      plugins={[Download, Fullscreen, Video, Zoom]}
      styles={{
        container: { backgroundColor: "rgba(0, 0, 0, 0.8)" },
        icon: { width: 24, height: 24 },
        toolbar: {
          margin: 8,
          borderRadius: 8,
          backgroundColor: "rgba(0, 0, 0, 0.5)",
        },
      }}
      controller={{ closeOnBackdropClick: !isFullscreen }}
      on={{
        enterFullscreen: () => setIsFullscreen(true),
        exitFullscreen: () => setIsFullscreen(false),
      }}
      video={{ controls: true, playsInline: true }}
      zoom={{
        scrollToZoom: true,
        maxZoomPixelRatio: 4,
        maxZoom: 4,
        supports: ["video"],
      }}
    />
  );
}
