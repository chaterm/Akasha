import { useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  attachmentExtension,
  isValidAttachmentRename,
  localAttachmentId,
} from "@docmost/editor-ext";
import {
  NodeViewContent,
  type NodeViewProps,
  NodeViewWrapper,
  useEditorState,
} from "@tiptap/react";
import { ActionIcon } from "@mantine/core";
import {
  IconCheck,
  IconPencil,
  IconTrash,
  IconUpload,
  IconX,
} from "@tabler/icons-react";
import { useIsEditable } from "@/features/editor/hooks/use-is-editable";
import { useTranslation } from "react-i18next";
import { AttachmentFileIcon } from "@/features/attachments/components/attachment-file-icon";
import { userAtom } from "@/features/user/atoms/current-user-atom";
import { useAtomValue } from "jotai";
import { uploadFile } from "@/features/page/services/page-service";
import { getFileUploadSizeLimit, getFileUrl } from "@/lib/config";
import { formatBytes } from "@/lib";
import { notifications } from "@mantine/notifications";
import { notifyError } from "@/lib/errors";
import { renameAttachmentReferences } from "./rename-attachment-references";
import classes from "./file-list.module.css";

export function FileListRow({
  editor,
  node,
  selected,
  getPos,
  deleteNode,
}: NodeViewProps) {
  const { t } = useTranslation();
  const editable = useIsEditable(editor);
  const [renaming, setRenaming] = useState<string | null>(null);
  const id = localAttachmentId(node.attrs);
  const name = node.attrs.name;
  const canRename = editable && !!id && typeof name === "string" && !!name;

  if (renaming && (!canRename || renaming !== id)) setRenaming(null);

  function rename(original: string, next: string) {
    setRenaming(null);
    if (editor.isDestroyed || !editor.isEditable || next === original) return;
    const pos = getPos();
    const { doc, tr } = editor.state;
    const current = pos === undefined ? null : doc.nodeAt(pos);
    if (
      !current ||
      localAttachmentId(current.attrs) !== id ||
      current.attrs.name !== original
    ) {
      notifications.show({
        color: "red",
        message: t("The file name changed. Please try again."),
      });
      return;
    }

    // Keep repeated references in sync and undo them as one editor operation.
    renameAttachmentReferences(tr, id, original, next);
    editor.view.dispatch(tr);
  }

  return (
    <NodeViewWrapper
      className={classes.row}
      data-drag-handle
      data-selected={selected || undefined}
      data-actions={editable || undefined}
    >
      <FileListRowContent node={node}>
        {canRename && renaming && (
          <FileNameInput
            name={name}
            onSave={rename}
            onCancel={() => setRenaming(null)}
          />
        )}
      </FileListRowContent>
      {editable && !renaming && (
        <div
          className={classes.actions}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => event.stopPropagation()}
        >
          {canRename && (
            <ActionIcon
              type="button"
              variant="subtle"
              color="gray"
              title={t("Rename file")}
              aria-label={`${t("Rename file")}: ${name}`}
              onClick={() => setRenaming(id)}
            >
              <IconPencil size={16} />
            </ActionIcon>
          )}
          <ActionIcon
            type="button"
            variant="subtle"
            color="red"
            title={t("Delete row")}
            aria-label={[t("Delete row"), name].filter(Boolean).join(": ")}
            onClick={() => {
              if (!editor.isDestroyed && editor.isEditable) deleteNode();
            }}
          >
            <IconTrash size={16} />
          </ActionIcon>
        </div>
      )}
    </NodeViewWrapper>
  );
}

function FileNameInput({
  name,
  onSave,
  onCancel,
}: {
  name: string;
  onSave: (original: string, next: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [original] = useState(name);
  const extension = attachmentExtension(original);
  const [draft, setDraft] = useState(
    original.slice(0, original.length - extension.length),
  );
  const [error, setError] = useState("");

  function save() {
    const next = draft.trim() + extension;
    if (!draft.trim() || !isValidAttachmentRename(original, next)) {
      setError(
        t(
          "Enter a valid file name (up to 255 bytes) without changing the extension.",
        ),
      );
      return;
    }
    onSave(original, next);
  }

  return (
    <div
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          save();
        }
      }}
    >
      <div className={classes.rename}>
        <input
          autoFocus
          aria-label={t("Rename file")}
          aria-invalid={!!error}
          value={draft}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setError("");
          }}
        />
        {extension && <span>{extension}</span>}
        <ActionIcon
          type="button"
          variant="subtle"
          aria-label={t("Save")}
          title={t("Save")}
          onClick={save}
        >
          <IconCheck size={16} />
        </ActionIcon>
        <ActionIcon
          type="button"
          variant="subtle"
          color="gray"
          aria-label={t("Cancel")}
          title={t("Cancel")}
          onClick={onCancel}
        >
          <IconX size={16} />
        </ActionIcon>
      </div>
      {error && (
        <div role="alert" className={classes.error}>
          {error}
        </div>
      )}
    </div>
  );
}

export function FileListRowContent({
  node,
  children,
}: Pick<NodeViewProps, "node"> & { children?: ReactNode }) {
  const { t } = useTranslation();
  const { url, name, mime, modifiedAt, modifiedBy, comment } = node.attrs;
  const fileExt = name?.match(/\.[^.]+$/)?.[0];

  return (
    <>
      <div className={classes.filename} contentEditable={false}>
        <AttachmentFileIcon fileExt={fileExt} mimeType={mime} size={22} />
        <div className={classes.nameContent}>
          {children ||
            (url ? (
              <a
                href={getFileUrl(url)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {name}
              </a>
            ) : (
              <span title={t("File is unavailable")}>{name}</span>
            ))}
          {comment && <div className={classes.comment}>{comment}</div>}
        </div>
      </div>
      <div className={classes.modified} contentEditable={false}>
        {modifiedAt && <time dateTime={modifiedAt}>{modifiedAt}</time>}
        {modifiedBy && (
          <span data-file-author>
            {modifiedAt && " "}
            {modifiedBy}
          </span>
        )}
      </div>
    </>
  );
}

export default function FileListView({ editor, node, getPos }: NodeViewProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const user = useAtomValue(userAtom);
  const pageId = useEditorState({
    editor,
    selector: ({ editor }) =>
      editor.isEditable
        ? (editor.storage as unknown as { pageId?: string }).pageId
        : undefined,
  });

  async function addFiles(files: File[]) {
    if (!pageId || busy.current || !files.length) return;
    busy.current = true;
    setUploading(true);
    try {
      for (const file of files) {
        const pos = getPos();
        const list = pos === undefined ? null : editor.state.doc.nodeAt(pos);
        if (
          editor.isDestroyed ||
          !editor.isEditable ||
          list?.type.name !== "fileList"
        )
          break;
        if (file.size > getFileUploadSizeLimit()) {
          notifications.show({
            color: "red",
            message: t("File exceeds the {{limit}} attachment limit", {
              limit: formatBytes(getFileUploadSizeLimit()),
            }),
          });
          continue;
        }

        try {
          const attachment = await uploadFile(file, pageId);
          const currentPos = getPos();
          if (
            editor.isDestroyed ||
            !editor.isEditable ||
            currentPos === undefined
          )
            break;
          const currentList = editor.state.doc.nodeAt(currentPos);
          if (currentList?.type.name !== "fileList") break;
          const row = editor.schema.nodes.attachment.create({
            attachmentId: attachment.id,
            url: `/api/files/${attachment.id}/${encodeURIComponent(attachment.fileName)}`,
            name: attachment.fileName,
            mime: attachment.mimeType,
            size: attachment.fileSize,
            modifiedAt: attachment.updatedAt?.slice(0, 10),
            modifiedBy: user?.name || null,
          });
          editor.view.dispatch(
            editor.state.tr.insert(currentPos + currentList.nodeSize - 1, row),
          );
        } catch (err) {
          notifyError(err, "Failed to upload file");
        }
      }
    } finally {
      busy.current = false;
      setUploading(false);
    }
  }

  function handleDragOver(event: DragEvent<HTMLButtonElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(true);
  }

  return (
    <NodeViewWrapper className={classes.list} data-file-list="">
      <div className={classes.header} contentEditable={false}>
        <span>{t("File")}</span>
        <span>{t("Modified")}</span>
      </div>
      <NodeViewContent />
      {!node.childCount && (
        <div className={classes.empty} contentEditable={false}>
          {t("No files")}
        </div>
      )}
      {pageId && (
        <div contentEditable={false}>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void addFiles(files);
            }}
          />
          <button
            type="button"
            className={classes.dropZone}
            disabled={uploading}
            data-dragging={dragging || undefined}
            onClick={() => input.current?.click()}
            onDragOver={handleDragOver}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              if (!event.dataTransfer.files.length) return;
              event.preventDefault();
              event.stopPropagation();
              setDragging(false);
              void addFiles(Array.from(event.dataTransfer.files));
            }}
          >
            <IconUpload size={18} />
            {uploading ? t("Uploading files…") : t("Drop files here or browse")}
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}
