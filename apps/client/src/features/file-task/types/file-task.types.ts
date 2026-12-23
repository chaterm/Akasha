export interface IFileTask {
  id: string;
  type: "import" | "export";
  source: string;
  status: string;
  fileName: string;
  filePath: string;
  fileSize: number;
  fileExt: string;
  metadata?: { report?: ConfluenceXmlImportReport };
  errorMessage: string | null;
  creatorId: string;
  spaceId: string;
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ConfluenceXmlImportReport {
  sourcePages: number;
  matchedPages: number;
  restrictedPages: number;
  unmatchedPageIds: string[];
  pageVersions: number;
  missingBodies: number;
  draftsSkipped: number;
  attachmentVersions: number;
  pendingAttachmentVersions: number;
  currentAttachments: number;
  historyOnlyAttachments: number;
  snapshotFiles: number;
  missingFiles: number;
  unresolvedReferences: number;
  deletedAttachmentsSkipped: number;
  insertedVersions: number;
  insertedFiles: number;
}
