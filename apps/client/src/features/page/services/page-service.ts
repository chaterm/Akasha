import api from "@/lib/api-client";
import {
  ICopyPageToSpace,
  ExportFormat,
  IExportPageParams,
  IMovePage,
  IMovePageToSpace,
  IPage,
  IPageInput,
  SidebarPagesParams,
} from "@/features/page/types/page.types";
import { QueryParams } from "@/lib/types";
import { IPagination } from "@/lib/types.ts";
import { InfiniteData } from "@tanstack/react-query";
import { IFileTask } from "@/features/file-task/types/file-task.types.ts";
import { IAttachment } from "@/features/attachments/types/attachment.types.ts";

export async function createPage(
  data: Partial<Omit<IPage, "content">> & {
    content?: unknown;
    format?: "json" | "markdown" | "html";
  },
): Promise<IPage> {
  const req = await api.post<IPage>("/pages/create", data);
  return req.data;
}

export async function getPageById(
  pageInput: Partial<IPageInput>,
): Promise<IPage> {
  const req = await api.post<IPage>("/pages/info", pageInput);
  return req.data;
}

export async function updatePage(data: Partial<IPageInput>): Promise<IPage> {
  const req = await api.post<IPage>("/pages/update", data);
  return req.data;
}

export interface PublishPageKnowledgeResult {
  pageId: string;
  spaceId: string;
  runId: string;
  disposition: "created" | "coalesced" | "rerun_requested";
  mode: "incremental";
  knowledgeGeneration: number;
  indexMode: KnowledgeIndexMode;
  pageIndexMode: KnowledgeIndexMode | null;
}

export type KnowledgeIndexMode = "compiled" | "original";

export type KnowledgeSpaceIndexMode = KnowledgeIndexMode | "default";

export type KnowledgePageIndexModeChoice = KnowledgeIndexMode | "inherit";

export interface PagePublishCooldown {
  step: number;
  expiresAt: number | null;
}

export type PageCompileStatus =
  | "completed"
  | "compiling"
  | "failed"
  | "not_compiled"
  | "outdated";

export interface PageCompileStatusResult {
  status: PageCompileStatus;
  runId?: string;
  startedAt?: string;
  finishedAt?: string;
  failedAt?: string;
  errorMessage?: string;
  sourceVersion?: number;
  publishedSourceVersion?: number;
  configuredIndexMode?: KnowledgeIndexMode;
  pageIndexMode?: KnowledgeIndexMode | null;
  spaceIndexMode?: KnowledgeSpaceIndexMode;
  publishedIndexMode?: KnowledgeIndexMode;
}

export async function getPageCompileStatus(
  pageId: string,
): Promise<PageCompileStatusResult> {
  const req = await api.get<PageCompileStatusResult>(
    `/llm-wiki/pages/${pageId}/compile-status`,
  );
  return req.data;
}

export async function getPagePublishCooldown(
  pageId: string,
): Promise<PagePublishCooldown> {
  const req = await api.get<PagePublishCooldown>(
    `/llm-wiki/pages/${pageId}/publish-cooldown`,
  );
  return req.data;
}

export async function setPageIndexMode(
  pageId: string,
  indexMode: KnowledgePageIndexModeChoice,
): Promise<PageCompileStatusResult> {
  const req = await api.post<PageCompileStatusResult>(
    `/llm-wiki/pages/${pageId}/index-mode`,
    { indexMode },
  );
  return req.data;
}

export async function publishPageKnowledge(
  pageId: string,
  indexMode: KnowledgePageIndexModeChoice = "inherit",
): Promise<PublishPageKnowledgeResult> {
  const req = await api.post<PublishPageKnowledgeResult>(
    `/llm-wiki/pages/${pageId}/publish`,
    { indexMode },
  );
  return req.data;
}

export async function deletePage(
  pageId: string,
  permanentlyDelete = false,
): Promise<void> {
  await api.post("/pages/delete", { pageId, permanentlyDelete });
}

export async function getDeletedPages(
  spaceId: string,
  params?: QueryParams,
): Promise<IPagination<IPage>> {
  const req = await api.post("/pages/trash", { spaceId, ...params });
  return req.data;
}

export async function restorePage(pageId: string): Promise<IPage> {
  const response = await api.post<IPage>("/pages/restore", { pageId });
  return response.data;
}

export async function movePage(data: IMovePage): Promise<void> {
  await api.post<void>("/pages/move", data);
}

export async function movePageToSpace(data: IMovePageToSpace): Promise<void> {
  await api.post<void>("/pages/move-to-space", data);
}

export async function duplicatePage(data: ICopyPageToSpace): Promise<IPage> {
  const req = await api.post<IPage>("/pages/duplicate", data);
  return req.data;
}

export async function getSidebarPages(
  params: SidebarPagesParams,
): Promise<IPagination<IPage>> {
  const req = await api.post("/pages/sidebar-pages", params);
  return req.data;
}

export async function getAllSidebarPages(
  params: SidebarPagesParams,
): Promise<InfiniteData<IPagination<IPage>, unknown>> {
  let cursor: string | undefined = undefined;
  const pages: IPagination<IPage>[] = [];
  const pageParams: (string | undefined)[] = [];

  do {
    const req = await api.post("/pages/sidebar-pages", {
      ...params,
      cursor,
      limit: 100,
    });

    const data: IPagination<IPage> = req.data;
    pages.push(data);
    pageParams.push(cursor);

    cursor = data.meta.nextCursor ?? undefined;
  } while (cursor);

  return {
    pageParams,
    pages,
  };
}

export async function getPageBreadcrumbs(
  pageId: string,
): Promise<Partial<IPage[]>> {
  const req = await api.post("/pages/breadcrumbs", { pageId });
  return req.data;
}

export async function getRecentChanges(
  params?: QueryParams & { spaceId?: string },
): Promise<IPagination<IPage>> {
  const req = await api.post("/pages/recent", params);
  return req.data;
}

export async function getCreatedByPages(
  params?: QueryParams & { userId?: string; spaceId?: string },
): Promise<IPagination<IPage>> {
  const req = await api.post("/pages/created-by-user", params);
  return req.data;
}

export async function exportPage(
  data: IExportPageParams,
  signal?: AbortSignal,
) {
  const req = await api.post<Blob>("/pages/export", data, {
    responseType: "blob",
    signal,
  });

  const extension =
    req.data.type === "application/zip"
      ? "zip"
      : data.format === ExportFormat.Markdown
        ? "md"
        : data.format;
  const disposition = req.headers["content-disposition"];
  const fileName =
    /filename="?([^";]+)"?/i.exec(disposition ?? "")?.[1] ??
    `${data.pageId}.${extension}`;

  try {
    return { blob: req.data, fileName: decodeURIComponent(fileName) };
  } catch {
    return { blob: req.data, fileName };
  }
}

export async function importPage(file: File, spaceId: string) {
  const formData = new FormData();
  formData.append("spaceId", spaceId);
  formData.append("file", file);

  const req = await api.post<IPage>("/pages/import", formData, {
    headers: {
      "Content-Type": "multipart/form-data",
    },
  });

  return req.data;
}

export async function importZip(
  file: File,
  spaceId: string,
  source = "generic",
  previewTaskId?: string,
): Promise<IFileTask> {
  const formData = new FormData();
  formData.append("spaceId", spaceId);
  formData.append("source", source);
  if (previewTaskId) formData.append("previewTaskId", previewTaskId);
  formData.append("file", file);

  const req = await api.post<any>("/pages/import-zip", formData, {
    headers: {
      "Content-Type": "multipart/form-data",
    },
  });

  return req.data;
}

export async function getAttachmentInfo(
  attachmentId: string,
): Promise<IAttachment> {
  const req = await api.post<IAttachment>("/files/info", {
    attachmentId,
  });
  return req.data;
}

export async function uploadFile(
  file: File,
  pageId: string,
  attachmentId?: string,
): Promise<IAttachment> {
  const formData = new FormData();
  if (attachmentId) {
    formData.append("attachmentId", attachmentId);
  }
  formData.append("pageId", pageId);
  formData.append("file", file);

  const req = await api.post<IAttachment>("/files/upload", formData, {
    headers: {
      "Content-Type": "multipart/form-data",
    },
  });

  return req as unknown as IAttachment;
}
