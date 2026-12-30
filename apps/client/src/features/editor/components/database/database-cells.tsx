import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Button,
  Checkbox,
  Group,
  NumberInput,
  Popover,
  Slider,
  Textarea,
} from "@mantine/core";
import { DatePicker, DatesProvider } from "@mantine/dates";
import { IconCheck } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import {
  getDatabaseCellText,
  getDatabaseUrlHref,
  normalizeDatabaseCellValue,
  parseDatabaseNumber,
  readDatabaseValue,
  setDatabaseCellValue,
  updateDatabaseColumn,
  type DatabaseCellValue,
  type DatabaseColumn,
  type DatabaseRowData,
  type DatabaseSelectOption,
} from "@docmost/editor-ext";
import { getDayjsLocale } from "@/lib/dayjs-locale.ts";
import type { DatabaseContext } from "./database-context";
import { stopBubbling } from "./database-context";
import { ChipList, Highlighted, OptionLabel } from "./database-ui";
import { ReferenceEditor } from "./database-reference";
import { TagSelect } from "./tag-select";
import { focusWithoutScroll, parseDateKey } from "./database-utils";
import classes from "./database.module.css";

export type EditDoneReason =
  | "enter"
  | "tab"
  | "shiftTab"
  | "escape"
  | "blur"
  | "done";

export function writeCell(
  db: DatabaseContext,
  rowId: string,
  columnId: string,
  value: DatabaseCellValue,
) {
  db.apply((tr, pos) => setDatabaseCellValue(tr, pos, rowId, columnId, value));
}

export function formatDateValue(value: string, locale: string): string {
  return parseDateKey(value).toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function progressColor(value: number): string {
  if (value >= 100) return "green";
  if (value >= 70) return "blue";
  if (value >= 40) return "yellow";
  if (value >= 10) return "orange";
  return "red";
}

function ProgressBar({ value }: { value: number }) {
  return (
    <span
      className={classes.progress}
      style={
        {
          "--progress": `${value}%`,
          "--progress-color": `var(--mantine-color-${progressColor(value)}-6)`,
        } as CSSProperties
      }
    >
      <span className={classes.progressTrack}>
        <span className={classes.progressFill} />
      </span>
      <span className={classes.progressNumber}>{value}%</span>
    </span>
  );
}

export function CellDisplay({
  db,
  column,
  row,
  wrap,
}: {
  db: Pick<DatabaseContext, "locale"> & { search?: string };
  column: DatabaseColumn;
  row: DatabaseRowData;
  wrap?: boolean;
}): ReactNode {
  const value = readDatabaseValue(column, row);
  switch (column.type) {
    case "person":
    case "page": {
      const ids = value as string[];
      if (!ids.length) return null;
      return (
        <ChipList
          type={column.type}
          options={ids.map(
            (id) => column.options!.find((option) => option.id === id)!,
          )}
          search={db.search}
          wrap={wrap}
        />
      );
    }
    case "select":
    case "multiSelect": {
      const ids = Array.isArray(value) ? value : value ? [value as string] : [];
      if (!ids.length) return null;
      return (
        <Group
          gap={4}
          wrap={wrap ? "wrap" : "nowrap"}
          className={classes.badges}
        >
          {ids.map((id) => (
            <OptionLabel
              key={id}
              type={column.type}
              option={column.options!.find((option) => option.id === id)!}
              search={db.search}
            />
          ))}
        </Group>
      );
    }
    case "checkbox":
      return value ? <IconCheck size={15} /> : null;
    case "progress":
      return value === null ? null : <ProgressBar value={value as number} />;
    case "date":
      return value ? (
        <span>
          <Highlighted
            text={formatDateValue(value as string, db.locale)}
            search={db.search}
          />
        </span>
      ) : null;
    case "url": {
      const text = value as string;
      if (!text) return null;
      const href = getDatabaseUrlHref(text);
      return href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={text}
          className={classes.link}
          onClick={(event) => event.stopPropagation()}
        >
          <Highlighted text={text} search={db.search} />
        </a>
      ) : (
        <span title={text} className={classes.ellipsis}>
          <Highlighted text={text} search={db.search} />
        </span>
      );
    }
    default: {
      const text = getDatabaseCellText(column, value, db.locale);
      return text ? (
        <span className={wrap ? undefined : classes.ellipsis}>
          <Highlighted text={text} search={db.search} />
        </span>
      ) : null;
    }
  }
}

function editorKeys(
  event: KeyboardEvent<HTMLElement>,
  commit: () => void,
  cancel: () => void,
  onDone: (reason: EditDoneReason) => void,
) {
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
    return;
  if (event.key === "Enter") {
    if (event.shiftKey && event.currentTarget instanceof HTMLTextAreaElement)
      return;
    event.preventDefault();
    commit();
    onDone("enter");
  } else if (event.key === "Tab") {
    event.preventDefault();
    commit();
    onDone(event.shiftKey ? "shiftTab" : "tab");
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    cancel();
    onDone("escape");
  }
}

interface EditorProps {
  db: DatabaseContext;
  row: DatabaseRowData;
  column: DatabaseColumn;
  initialText?: string;
  multiline?: boolean;
  onDone: (reason: EditDoneReason) => void;
}

type TextControl = HTMLInputElement | HTMLTextAreaElement;

function TextEditor({
  db,
  row,
  column,
  initialText,
  multiline,
  onDone,
  numeric,
}: EditorProps & { numeric?: boolean }) {
  const value = normalizeDatabaseCellValue(
    column.type,
    row.values[column.id] ?? null,
  );
  const original = value === null ? "" : String(value);
  const [draft, setDraft] = useState(initialText ?? original);
  const draftRef = useRef(initialText ?? original);
  const done = useRef(false);

  const commit = (nextDraft = draftRef.current) => {
    if (done.current) return;
    done.current = true;
    if (nextDraft === original) return;
    if (numeric) {
      const number = parseDatabaseNumber(nextDraft, db.locale);
      if (number === null && nextDraft.trim()) return;
      writeCell(db, row.id, column.id, number);
    } else {
      writeCell(db, row.id, column.id, nextDraft);
    }
  };

  const inputProps = {
    value: draft,
    onFocus: (event: FocusEvent<TextControl>) => {
      if (initialText === undefined) event.currentTarget.select();
    },
    onChange: (event: ChangeEvent<TextControl>) => {
      draftRef.current = event.currentTarget.value;
      setDraft(event.currentTarget.value);
    },
    onBlur: () => {
      commit();
      onDone("blur");
    },
    onKeyDown: (event: KeyboardEvent<TextControl>) =>
      editorKeys(
        event,
        () => commit(event.currentTarget.value),
        () => (done.current = true),
        onDone,
      ),
  };

  return multiline ? (
    <Textarea
      {...inputProps}
      ref={focusWithoutScroll}
      unstyled
      autosize
      minRows={1}
      maxRows={8}
      classNames={{ input: classes.cellInput }}
    />
  ) : (
    <input
      {...inputProps}
      ref={focusWithoutScroll}
      className={classes.cellInput}
      data-numeric={numeric || undefined}
      inputMode={numeric ? "decimal" : undefined}
    />
  );
}

interface PopoverEditorProps extends EditorProps {
  anchor: ReactNode;
}

function SelectEditor({ db, row, column, onDone, anchor }: PopoverEditorProps) {
  const value = readDatabaseValue(column, row);
  const ids = Array.isArray(value) ? value : value ? [value as string] : [];
  const multiple = column.type === "multiSelect";
  return (
    <Popover
      opened
      onChange={(opened) => !opened && onDone("blur")}
      position="bottom-start"
      width={300}
      shadow="md"
      withinPortal
    >
      <Popover.Target>
        <div className={classes.editorAnchor}>{anchor}</div>
      </Popover.Target>
      <Popover.Dropdown {...stopBubbling} p={4}>
        <TagSelect
          options={column.options ?? []}
          value={ids}
          multiple={multiple}
          onChange={(next) =>
            writeCell(
              db,
              row.id,
              column.id,
              multiple ? next : (next[0] ?? null),
            )
          }
          onOptionsChange={(options: DatabaseSelectOption[]) =>
            db.apply((tr, pos) =>
              updateDatabaseColumn(tr, pos, column.id, { options }),
            )
          }
          onClose={() => onDone("done")}
        />
      </Popover.Dropdown>
    </Popover>
  );
}

function DateEditor({ db, row, column, onDone, anchor }: PopoverEditorProps) {
  const { t } = useTranslation();
  const value = normalizeDatabaseCellValue(
    "date",
    row.values[column.id] ?? null,
  ) as string | null;
  const write = (next: string | null) => {
    writeCell(db, row.id, column.id, next);
    onDone("done");
  };
  return (
    <Popover
      opened
      onChange={(opened) => !opened && onDone("blur")}
      position="bottom-start"
      shadow="md"
      trapFocus
      withinPortal
    >
      <Popover.Target>
        <div className={classes.editorAnchor}>{anchor}</div>
      </Popover.Target>
      <Popover.Dropdown {...stopBubbling} p="xs">
        <DatesProvider settings={{ locale: getDayjsLocale(db.locale) }}>
          <DatePicker
            size="xs"
            value={value}
            defaultDate={value ?? undefined}
            onChange={(next) => write(next ? String(next).slice(0, 10) : null)}
          />
        </DatesProvider>
        {value && (
          <Button
            size="xs"
            variant="subtle"
            color="gray"
            fullWidth
            mt={4}
            onClick={() => write(null)}
          >
            {t("Clear")}
          </Button>
        )}
      </Popover.Dropdown>
    </Popover>
  );
}

function ProgressEditor({
  db,
  row,
  column,
  initialText,
  onDone,
  anchor,
}: PopoverEditorProps) {
  const { t } = useTranslation();
  const original = normalizeDatabaseCellValue(
    "progress",
    row.values[column.id] ?? null,
  ) as number | null;
  const typed =
    initialText === undefined
      ? undefined
      : (normalizeDatabaseCellValue("progress", initialText) as number | null);
  const [draft, setDraft] = useState<number>(typed ?? original ?? 0);
  const [text, setText] = useState<string | number>(
    initialText ?? original ?? 0,
  );
  const done = useRef(false);

  const finish = (reason: EditDoneReason, save = true) => {
    if (done.current) return;
    done.current = true;
    if (save && draft !== original) writeCell(db, row.id, column.id, draft);
    onDone(reason);
  };
  const set = (next: number) => {
    const value = normalizeDatabaseCellValue("progress", next) as number;
    setDraft(value);
    setText(value);
  };

  return (
    <Popover
      opened
      onChange={(opened) => !opened && finish("blur")}
      position="bottom-start"
      width={260}
      shadow="md"
      trapFocus
      closeOnEscape={false}
      withinPortal
    >
      <Popover.Target>
        <div className={classes.editorAnchor}>{anchor}</div>
      </Popover.Target>
      <Popover.Dropdown
        {...stopBubbling}
        p="xs"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            finish("escape", false);
          }
        }}
      >
        <Group gap="xs" wrap="nowrap">
          <Slider
            flex={1}
            min={0}
            max={100}
            step={1}
            value={draft}
            color={progressColor(draft)}
            label={null}
            aria-label={column.name || t("Progress")}
            onChange={set}
          />
          <NumberInput
            data-autofocus
            size="xs"
            w={72}
            min={0}
            max={100}
            clampBehavior="strict"
            allowDecimal={false}
            allowNegative={false}
            suffix="%"
            value={text}
            onChange={(next) => {
              setText(next);
              if (typeof next === "number") setDraft(next);
            }}
            onFocus={(event) => {
              if (initialText === undefined) event.currentTarget.select();
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" || event.key === "Tab") {
                event.preventDefault();
                finish(
                  event.key === "Enter"
                    ? "enter"
                    : event.shiftKey
                      ? "shiftTab"
                      : "tab",
                );
              }
            }}
          />
        </Group>
        <Group gap={4} mt={6}>
          {[0, 25, 50, 75, 100].map((step) => (
            <Button
              key={step}
              size="compact-xs"
              variant={draft === step ? "light" : "subtle"}
              color="gray"
              onClick={() => set(step)}
            >
              {step}%
            </Button>
          ))}
          <Button size="compact-xs" ml="auto" onClick={() => finish("done")}>
            {t("Confirm")}
          </Button>
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
}

export function CellEditor(props: PopoverEditorProps) {
  switch (props.column.type) {
    case "select":
    case "multiSelect":
      return <SelectEditor {...props} />;
    case "person":
    case "page":
      return <ReferenceEditor {...props} onDone={() => props.onDone("done")} />;
    case "date":
      return <DateEditor {...props} />;
    case "number":
      return <TextEditor {...props} numeric />;
    case "progress":
      return <ProgressEditor {...props} />;
    case "checkbox":
      return <>{props.anchor}</>;
    default:
      return <TextEditor {...props} />;
  }
}

export function toggleCheckbox(
  db: DatabaseContext,
  row: DatabaseRowData,
  column: DatabaseColumn,
) {
  writeCell(db, row.id, column.id, row.values[column.id] !== true);
}

export function FieldValue({
  db,
  row,
  column,
  placeholder,
  multiline,
  onEditingChange,
  editOnDoubleClick,
}: {
  db: DatabaseContext;
  row: DatabaseRowData;
  column: DatabaseColumn;
  placeholder?: string;
  multiline?: boolean;
  onEditingChange?: (editing: boolean) => void;
  editOnDoubleClick?: boolean;
}) {
  const { t } = useTranslation();
  const [editing, setEditingState] = useState(false);
  const editingRef = useRef(false);
  const setEditing = (next: boolean) => {
    if (editingRef.current === next) return;
    editingRef.current = next;
    setEditingState(next);
    onEditingChange?.(next);
  };
  useEffect(
    () => () => {
      if (editingRef.current) onEditingChange?.(false);
    },
    [],
  );

  if (column.type === "checkbox") {
    return (
      <div className={classes.fieldDisplay}>
        <Checkbox
          size="xs"
          checked={row.values[column.id] === true}
          disabled={!db.editable}
          aria-label={column.name}
          onChange={() => toggleCheckbox(db, row, column)}
        />
      </div>
    );
  }

  const shown = CellDisplay({ db, column, row, wrap: true });
  const anchor = (
    <div
      className={classes.fieldDisplay}
      data-multiline={multiline || undefined}
    >
      {shown ?? (
        <span className={classes.placeholder}>{placeholder ?? t("Empty")}</span>
      )}
    </div>
  );

  if (!db.editable) return anchor;
  if (editing) {
    return (
      <div className={classes.fieldEditing} data-editing>
        <CellEditor
          db={db}
          row={row}
          column={column}
          multiline={multiline}
          anchor={anchor}
          onDone={() => setEditing(false)}
        />
      </div>
    );
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className={classes.fieldValue}
      onClick={editOnDoubleClick ? undefined : () => setEditing(true)}
      onDoubleClick={editOnDoubleClick ? () => setEditing(true) : undefined}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          setEditing(true);
        }
      }}
    >
      {anchor}
    </div>
  );
}
