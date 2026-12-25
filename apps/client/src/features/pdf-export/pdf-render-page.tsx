import "@/features/editor/styles/index.css";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import ReadonlyPageEditor from "@/features/editor/readonly-page-editor";
import { Container } from "@mantine/core";
import { ImagePreviewEnabledContext } from "@/features/editor/components/common/lightbox-view";
import "./pdf-render-page.css";

type PdfRenderData = {
  pageId: string;
  title: string;
  content: any;
};

export default function PdfRenderPage() {
  const { pageId } = useParams<{ pageId: string }>();

  const [data, setData] = useState<PdfRenderData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!pageId) {
      setError("Missing page ID");
      return;
    }

    fetch("/api/pdf-export/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pageId }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((result) => setData(result.data))
      .catch((err) => setError(err.message));
  }, [pageId]);

  useEffect(() => {
    if (data?.title) {
      document.title = data.title;
    }
  }, [data?.title]);

  if (error) {
    return <div data-pdf-render-error>{error}</div>;
  }

  if (!data) {
    return null;
  }

  return (
    <Container component="main" className="pdf-render-page" size={900} p={0}>
      <ImagePreviewEnabledContext.Provider value={false}>
        <ReadonlyPageEditor
          key={data.pageId}
          title={data.title.replace(/&/g, "&amp;").replace(/</g, "&lt;")}
          content={data.content}
          pageId={data.pageId}
        />
      </ImagePreviewEnabledContext.Provider>
    </Container>
  );
}
