import { MantineProvider } from "@mantine/core";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildDatabaseJSON,
  changeDatabaseColumnType,
  Database,
  deleteDatabaseColumn,
  deleteDatabaseRow,
  insertDatabaseRow,
  DatabaseCell,
  DatabaseRow,
  readDatabaseRows,
  setDatabaseCellValue,
  updateDatabaseView,
} from "@docmost/editor-ext";
import DatabaseView from "./database-view";
import { clampText } from "./database-ui";

vi.mock("@/features/search/services/search-service", () => ({
  resolvePages: vi.fn(async (ids: string[]) =>
    ids.includes("p1")
      ? [{ id: "p1", title: "Spec", slugId: "abc", space: { slug: "eng" } }]
      : [],
  ),
  searchSuggestions: vi.fn(async () => ({ users: [], pages: [] })),
}));

vi.mock("@/features/user/atoms/current-user-atom", async () => {
  const { atom } = await import("jotai");
  return {
    userAtom: atom({ id: "u1", name: "Ann", avatarUrl: "" }),
    currentUserAtom: atom(null),
  };
});

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options?.[name] ?? "")),
    i18n: { language: "en-US" },
  }),
}));

const doc = {
  type: "doc",
  content: [
    buildDatabaseJSON({
      id: "db1",
      title: "Tasks",
      columns: [
        { id: "name", name: "Name", type: "text" },
        {
          id: "status",
          name: "Status",
          type: "select",
          options: [
            { id: "todo", name: "To do", color: "gray" },
            { id: "done", name: "Done", color: "green" },
          ],
        },
        { id: "due", name: "Due", type: "date" },
        {
          id: "owner",
          name: "Owner",
          type: "person",
          options: [
            { id: "u1", name: "Ann", color: "blue" },
            { id: "u2", name: "Bob", color: "blue" },
            { id: "u3", name: "Cid", color: "blue" },
          ],
        },
        {
          id: "doc",
          name: "Doc",
          type: "page",
          options: [
            { id: "p1", name: "", color: "blue" },
            { id: "p2", name: "", color: "blue" },
          ],
        },
        { id: "progress", name: "Progress", type: "progress" },
      ],
      views: [
        { id: "t", name: "Grid", type: "table" },
        { id: "k", name: "Board", type: "kanban", groupBy: "status" },
        { id: "c", name: "Cal", type: "calendar", dateColumnId: "due" },
        { id: "l", name: "Plan", type: "agenda", dateColumnId: "due" },
        { id: "g", name: "Gantt", type: "timeline", dateColumnId: "due" },
        { id: "m", name: "Me", type: "mine" },
      ],
      rows: [
        {
          id: "r1",
          values: {
            name: "Write spec",
            status: "todo",
            owner: ["u1"],
            doc: ["p1"],
          },
        },
        {
          id: "r2",
          values: {
            name: "Ship it",
            status: "done",
            owner: ["u1"],
            doc: ["p2"],
            due: "2026-11-03",
            progress: 100,
          },
        },
        {
          id: "r3",
          values: { name: "Not mine", status: "todo", owner: ["u2"] },
        },
      ],
    }),
  ],
};

let editor: Editor | null = null;

function Harness() {
  const instance = useEditor({
    extensions: [
      StarterKit,
      Database.configure({ view: DatabaseView }),
      DatabaseRow,
      DatabaseCell,
    ],
    content: doc,
    immediatelyRender: true,
  });
  editor = instance;
  return <EditorContent editor={instance} />;
}

function renderEditor() {
  localStorage.clear();
  return render(
    <MantineProvider>
      <Harness />
    </MantineProvider>,
  );
}

const rows = () => readDatabaseRows(editor!.state.doc.child(0));

let elementsAtPoint: HTMLElement[] = [];

function groupRowIds(key: string) {
  return [
    ...document.querySelectorAll<HTMLElement>(
      `tr[data-row-id][data-row-group="${key}"]`,
    ),
  ].map((row) => row.dataset.rowId);
}

function selectCell(rowId: string, columnId = "name") {
  const cell = document.querySelector<HTMLElement>(
    `tr[data-row-id="${rowId}"] td[data-column-id="${columnId}"]`,
  )!;
  fireEvent.mouseDown(cell, { button: 0 });
  return cell;
}

function pressEscape() {
  const grid = document.querySelector<HTMLElement>("[data-db-focus]")!;
  fireEvent.keyDown(grid, { key: "Escape" });
}

function stubRowRects() {
  [...document.querySelectorAll<HTMLElement>("tbody tr")].forEach(
    (tr, index) => {
      tr.getBoundingClientRect = () =>
        ({
          top: index * 24,
          bottom: index * 24 + 24,
          height: 24,
          left: 0,
          right: 240,
          width: 240,
          x: 0,
          y: index * 24,
          toJSON: () => ({}),
        }) as DOMRect;
    },
  );
}

function firePointer(
  target: EventTarget,
  type: string,
  x: number,
  y: number,
  button = 0,
) {
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button,
      }),
    );
  });
}

function startRowDrag(source: string, target: HTMLElement, y: number) {
  const row = document.querySelector<HTMLElement>(
    `tr[data-row-id="${source}"]`,
  )!;
  const grip = row.querySelector<HTMLElement>('[class*="grip"]')!;
  elementsAtPoint = [target];
  firePointer(grip, "pointerdown", 10, 10);
  firePointer(window, "pointermove", 12, y);
}

function dropRow(y: number) {
  firePointer(window, "pointerup", 12, y);
}

const tableView = () =>
  editor!.state.doc
    .child(0)
    .attrs.views.find((view: any) => view.id === "t");

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as any;
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true,
    value: () => elementsAtPoint,
  });
});

describe("DatabaseView", () => {
  it("renders the table view with headers and rows", async () => {
    renderEditor();
    expect(await screen.findByText("Write spec")).toBeTruthy();
    expect(screen.getByText("Ship it")).toBeTruthy();
    expect(screen.getByText("Status")).toBeTruthy();
    expect(screen.getAllByText("To do").length).toBeGreaterThan(0);
  });

  it("edits a cell by typing, committing on Enter", async () => {
    renderEditor();
    const cell = (await screen.findByText("Write spec")).closest("td")!;
    fireEvent.mouseDown(cell, { button: 0 });
    const grid = cell.closest("[data-db-focus]")!;
    fireEvent.keyDown(grid, { key: "X" });
    const input = within(cell).getByDisplayValue("X");
    fireEvent.change(input, { target: { value: "Xylophone" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(rows()[0].values.name).toBe("Xylophone");
  });

  it.each([true, false])(
    "keeps Shift+Enter in the text editor and saves newlines on Enter (wrap=%s)",
    async (wrap) => {
      renderEditor();
      const cell = (await screen.findByText("Write spec")).closest("td")!;
      act(() => {
        editor!.view.dispatch(
          updateDatabaseView(editor!.state.tr, 0, "t", {
            columns: [
              { id: "name", width: null, align: null, hidden: false, wrap },
            ],
          }),
        );
      });
      expect(cell.hasAttribute("data-wrap")).toBe(wrap);
      fireEvent.doubleClick(cell);
      const input = within(cell).getByRole("textbox");
      expect(input).toBeInstanceOf(HTMLTextAreaElement);
      // jsdom leaves native text insertion to the test.
      expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(
        true,
      );
      expect(document.activeElement).toBe(input);
      expect(rows()).toHaveLength(3);
      fireEvent.change(input, { target: { value: "Write\nspec" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(rows()[0].values.name).toBe("Write\nspec");
      expect(
        screen
          .getByText("Ship it")
          .closest("td")!
          .hasAttribute("data-selected"),
      ).toBe(true);

      fireEvent.doubleClick(cell);
      const reopened = within(cell).getByRole("textbox") as HTMLTextAreaElement;
      expect(reopened.value).toBe("Write\nspec");
      fireEvent.change(reopened, { target: { value: "Discard" } });
      fireEvent.keyDown(reopened, { key: "Escape" });
      expect(rows()[0].values.name).toBe("Write\nspec");
    },
  );

  it("leaves multiline paste and IME confirmation to the active text cell", async () => {
    renderEditor();
    const cell = (await screen.findByText("Write spec")).closest("td")!;
    fireEvent.doubleClick(cell);
    const input = within(cell).getByRole("textbox");
    const text = "一\n二\t三";
    expect(
      fireEvent.paste(input, { clipboardData: { getData: () => text } }),
    ).toBe(true);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(rows()[0].values.name).toBe("Write spec");
    expect(document.activeElement).toBe(input);
    fireEvent.blur(input);
    expect(rows()[0].values.name).toBe(text);
    expect(rows()[1].values.name).toBe("Ship it");
  });

  it("does not insert a row on Shift+Enter outside the editor", async () => {
    renderEditor();
    const cell = (await screen.findByText("Write spec")).closest("td")!;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.keyDown(cell.closest("[data-db-focus]")!, {
      key: "Enter",
      shiftKey: true,
    });
    expect(rows()).toHaveLength(3);
    expect(within(cell).queryByRole("textbox")).toBeNull();
  });

  it("does not start a cell edit for an IME keydown with keyCode 229", async () => {
    renderEditor();
    const cell = (await screen.findByText("Write spec")).closest("td")!;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.keyDown(cell.closest("[data-db-focus]")!, {
      key: "x",
      keyCode: 229,
    });
    expect(within(cell).queryByRole("textbox")).toBeNull();
  });

  it("clears a selected cell with Backspace without touching the rest of the doc", async () => {
    renderEditor();
    const cell = (await screen.findByText("Ship it")).closest("td")!;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.keyDown(cell.closest("[data-db-focus]")!, { key: "Backspace" });
    expect(rows()[1].values.name).toBe("");
    expect(rows()).toHaveLength(3);
  });

  it("adds a row from the New row button", async () => {
    renderEditor();
    fireEvent.click(await screen.findByLabelText("New row"));
    expect(rows()).toHaveLength(4);
  });

  it("switches to the kanban and calendar views of the same rows", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    const lane = document.querySelector(
      '[data-lane-key="todo"]',
    ) as HTMLElement;
    expect(lane).toBeTruthy();
    expect(within(lane).getByText("Write spec")).toBeTruthy();
    expect(document.querySelector('[data-lane-key="done"]')).toBeTruthy();

    fireEvent.click(screen.getByText("Cal"));
    expect(
      document.querySelectorAll("[data-day]").length,
    ).toBeGreaterThanOrEqual(28);
    expect(screen.getByText("Unassigned (2)")).toBeTruthy();
  });

  it.each([true, false])(
    "toggles the unassigned calendar list and closes it when opening a task (editable=%s)",
    async (editable) => {
      renderEditor();
      fireEvent.click(await screen.findByText("Cal"));
      act(() => editor!.setEditable(editable));
      const trigger = screen.getByText("Unassigned (2)");
      fireEvent.click(trigger);
      expect(await screen.findByText("Write spec")).toBeTruthy();
      expect(screen.getByText("Not mine")).toBeTruthy();
      fireEvent.click(trigger);
      await waitFor(() => expect(screen.queryByText("Not mine")).toBeNull());

      fireEvent.click(trigger);
      fireEvent.click(await screen.findByText("Write spec"));
      expect(await screen.findByDisplayValue("Write spec")).toBeTruthy();
      await waitFor(() => expect(screen.queryByText("Not mine")).toBeNull());
    },
  );

  it("commits the current kanban text when Enter follows an immediate change", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    const card = document.querySelector('[data-card-id="r1"]') as HTMLElement;
    const field = within(card).getByText("Write spec");
    fireEvent.doubleClick(field);
    const input = within(card).getByDisplayValue("Write spec");
    fireEvent.change(input, { target: { value: "Keep this value" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(rows()[0].values.name).toBe("Keep this value");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("creates and selects a new option from the tag picker", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const cell = document.querySelector(
      'tr[data-row-id="r1"] td[data-type="select"]',
    ) as HTMLElement;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.keyDown(cell.closest("[data-db-focus]")!, { key: "Enter" });
    const hint = await screen.findByText("Select an option or create one");
    const input = hint.parentElement!.querySelector("input")!;
    expect(
      within(hint.parentElement!).getAllByText("To do").length,
    ).toBeGreaterThan(0);
    fireEvent.change(input, { target: { value: "Blocked" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    const column = editor!.state.doc
      .child(0)
      .attrs.columns.find((c: any) => c.id === "status");
    const created = column.options.find((o: any) => o.name === "Blocked");
    expect(created).toBeTruthy();
    expect(rows()[0].values.status).toBe(created.id);
  });

  it("opens popover editors without scrolling the page", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView);
    scrollIntoView.mockClear();
    const cell = document.querySelector(
      'tr[data-row-id="r1"] td[data-type="select"]',
    ) as HTMLElement;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.keyDown(cell.closest("[data-db-focus]")!, { key: "Enter" });
    const hint = await screen.findByText("Select an option or create one");
    const input = hint.parentElement!.querySelector("input")!;
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const calls = focus.mock.calls.filter(
      (_, i) => focus.mock.contexts[i] === input,
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const [options] of calls) {
      expect(options).toEqual({ preventScroll: true });
    }
    expect(scrollIntoView).not.toHaveBeenCalled();
    focus.mockRestore();
  });

  it("edits a table cell on double-click, single click only selects", async () => {
    renderEditor();
    const cell = (await screen.findByText("Write spec")).closest("td")!;
    fireEvent.mouseDown(cell, { button: 0 });
    expect(within(cell).queryByDisplayValue("Write spec")).toBeNull();
    fireEvent.doubleClick(cell);
    const input = within(cell).getByDisplayValue("Write spec");
    fireEvent.change(input, { target: { value: "Write it" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(rows()[0].values.name).toBe("Write it");
  });

  it("hides the row action bar while editing a cell", async () => {
    renderEditor();
    const cell = (await screen.findByText("Write spec")).closest("td")!;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.mouseUp(window);
    expect(screen.getByRole("toolbar", { name: "Row actions" })).toBeTruthy();
    fireEvent.doubleClick(cell);
    expect(within(cell).getByDisplayValue("Write spec")).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: "Row actions" })).toBeNull();
  });

  it("edits a multiline kanban title on double-click without opening the drawer", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    const card = document.querySelector('[data-card-id="r1"]') as HTMLElement;
    const field = within(card).getByText("Write spec");
    fireEvent.click(field);
    expect(within(card).queryByDisplayValue("Write spec")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.doubleClick(field);
    const input = within(card).getByDisplayValue("Write spec");
    expect(input).toBeInstanceOf(HTMLTextAreaElement);
    expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(
      true,
    );
    fireEvent.change(input, { target: { value: "Write\nspec" } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(rows()[0].values.name).toBe("Write spec");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(rows()[0].values.name).toBe("Write\nspec");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("preserves line breaks when editing kanban text properties", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    act(() => {
      const tr = editor!.state.tr;
      changeDatabaseColumnType(tr, 0, "progress", "text");
      setDatabaseCellValue(tr, 0, "r1", "progress", "First\nSecond");
      editor!.view.dispatch(tr);
    });
    const card = document.querySelector('[data-card-id="r1"]') as HTMLElement;
    const edit = () => {
      fireEvent.doubleClick(within(card).getByText("First Second"));
      return within(card).getByRole("textbox") as HTMLTextAreaElement;
    };
    const input = edit();
    expect(input).toBeInstanceOf(HTMLTextAreaElement);
    expect(input.value).toBe("First\nSecond");
    fireEvent.change(input, { target: { value: "Discard" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(rows()[0].values.progress).toBe("First\nSecond");
    const reopened = edit();
    fireEvent.change(reopened, { target: { value: "First\nSecond\nThird" } });
    fireEvent.blur(reopened);
    expect(rows()[0].values.progress).toBe("First\nSecond\nThird");
  });

  it("names a column after its type, following type changes", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    fireEvent.click(screen.getByLabelText("Add column"));
    const added = () => editor!.state.doc.child(0).attrs.columns.at(-1);
    expect(added().name).toBe("Text");
    fireEvent.click(await screen.findByText("Type"));
    fireEvent.click(await screen.findByText("Number"));
    expect(added()).toMatchObject({ type: "number", name: "Number" });
  });

  it("moves the keyboard selection onto the header row and opens its menu", async () => {
    renderEditor();
    const cell = (await screen.findByText("Write spec")).closest("td")!;
    fireEvent.mouseDown(cell, { button: 0 });
    const grid = cell.closest("[data-db-focus]")!;
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    const header = screen.getByText("Name").closest("th")!;
    expect(header.hasAttribute("data-selected")).toBe(true);
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(await screen.findByText("Insert column right")).toBeTruthy();
    expect(screen.queryByText("Hide in view")).toBeNull();
    expect(screen.queryByText("Delete column")).toBeNull();
  });

  it("hides a column from the column menu", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const dueHeader = screen.getByText("Due").closest("th")!;
    fireEvent.doubleClick(screen.getByText("Due"));
    expect(screen.queryByText("Hide in view")).toBeNull();
    fireEvent.click(within(dueHeader).getByLabelText("Column actions"));
    fireEvent.click(await screen.findByText("Hide in view"));
    const view = editor!.state.doc
      .child(0)
      .attrs.views.find((v: any) => v.id === "t");
    expect(view.columns.find((c: any) => c.id === "due").hidden).toBe(true);
    expect(screen.queryByText("Due")).toBeNull();
  });

  it("aligns a column from the inline toggle in the column menu", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const statusHeader = screen.getByText("Status").closest("th")!;
    fireEvent.click(within(statusHeader).getByLabelText("Column actions"));
    const label = await screen.findByText("Text alignment");
    const row = label.parentElement!.parentElement!;
    fireEvent.click(within(row).getByText("Right"));
    const view = editor!.state.doc
      .child(0)
      .attrs.views.find((v: any) => v.id === "t");
    expect(
      view.columns.find((entry: any) => entry.id === "status").align,
    ).toBe("right");
    expect(view.cellAligns?.r1?.status).toBeUndefined();
  });

  it("opens a row in the side peek and steps to the next row", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    selectCell("r1");
    fireEvent.click(screen.getByLabelText("Open details"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByDisplayValue("Write spec")).toBeTruthy();
    fireEvent.click(within(dialog).getByLabelText("Next"));
    const input = await within(dialog).findByDisplayValue("Ship it");
    fireEvent.change(input, { target: { value: "Ship it now" } });
    fireEvent.blur(input);
    expect(rows()[1].values.name).toBe("Ship it now");
  });

  it("moves a kanban card to another group from its menu", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    const card = document.querySelector(
      '[data-lane-key="todo"] [data-card-id="r1"]',
    ) as HTMLElement;
    fireEvent.click(within(card).getByLabelText("More"));
    const menu = await screen.findByText("Move to");
    const target = within(menu.parentElement as HTMLElement)
      .getAllByText("Done")
      .pop()!;
    fireEvent.click(target);
    expect(rows()[0].values.status).toBe("done");
    expect(
      document.querySelector('[data-lane-key="done"] [data-card-id="r1"]'),
    ).toBeTruthy();
  });

  it("numbers rows and groups the table by a select column", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    expect(
      document.querySelector("tbody tr td:nth-child(2)")?.textContent,
    ).toBe("1");
    act(() => {
      editor!.commands.command(({ tr }) => {
        updateDatabaseView(tr, 0, "t", { groupBy: "status" });
        return true;
      });
    });
    const groups = [...document.querySelectorAll("tr[data-group-key]")].map(
      (row) => (row as HTMLElement).dataset.groupKey,
    );
    expect(groups).toEqual(["todo", "done"]);
    fireEvent.click(screen.getAllByLabelText("Collapse")[0]);
    expect(screen.queryByText("Write spec")).toBeNull();
    expect(screen.getByText("Ship it")).toBeTruthy();
  });

  it("reorders whole groups by dragging a group header", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });

    stubRowRects();
    const sourceHeader = document.querySelector<HTMLElement>(
      'tr[data-group-key="todo"]',
    )!;
    const targetHeader = document.querySelector<HTMLElement>(
      'tr[data-group-key="done"]',
    )!;
    const y = targetHeader.getBoundingClientRect().bottom - 2;
    elementsAtPoint = [targetHeader];
    const grip = sourceHeader.querySelector<HTMLElement>('[class*="grip"]')!;
    firePointer(grip, "pointerdown", 10, 10);
    firePointer(window, "pointermove", 12, y);

    expect(
      document.querySelector('tr[data-group-key="done"][data-drop-after]'),
    ).toBeTruthy();
    expect(
      document.querySelector('tr[data-group-key="todo"][data-dragging]'),
    ).toBeTruthy();
    firePointer(window, "pointerup", 12, y);

    expect(tableView().groupOrder).toEqual(["done", "todo"]);
    const groupKeys = [
      ...document.querySelectorAll<HTMLElement>("tr[data-group-key]"),
    ].map((row) => row.dataset.groupKey);
    expect(groupKeys).toEqual(["done", "todo"]);
    expect(groupRowIds("done")).toEqual(["r2"]);
    expect(groupRowIds("todo")).toEqual(["r1", "r3"]);
  });

  it("reorders rows within the same group by dragging", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    expect(groupRowIds("todo")).toEqual(["r1", "r3"]);

    stubRowRects();
    const target = document.querySelector<HTMLElement>(
      'tr[data-row-id="r3"]',
    )!;
    const y = target.getBoundingClientRect().bottom - 2;
    startRowDrag("r1", target, y);

    expect(document.querySelector('tr[class*="rowDropEndRow"]')).toBeTruthy();
    dropRow(y);

    expect(tableView().cardOrder.todo).toEqual(["r3", "r1"]);
    expect(groupRowIds("todo")).toEqual(["r3", "r1"]);
    expect(rows()[0].values.status).toBe("todo");
  });

  it("moves a row into another group by dragging onto its rows", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });

    stubRowRects();
    const target = document.querySelector<HTMLElement>(
      'tr[data-row-id="r2"]',
    )!;
    const y = target.getBoundingClientRect().top + 4;
    startRowDrag("r1", target, y);
    dropRow(y);

    expect(rows()[0].values.status).toBe("done");
    expect(tableView().cardOrder.done).toEqual(["r1", "r2"]);
    expect(groupRowIds("done")).toEqual(["r1", "r2"]);
    expect(groupRowIds("todo")).toEqual(["r3"]);
  });

  it("moves a row onto an empty group header", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        setDatabaseCellValue(editor!.state.tr, 0, "r2", "status", "todo"),
      );
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    expect(groupRowIds("done")).toEqual([]);

    stubRowRects();
    const header = document.querySelector<HTMLElement>(
      'tr[data-group-key="done"]',
    )!;
    const y = header.getBoundingClientRect().top + 4;
    startRowDrag("r1", header, y);

    const highlighted = document.querySelector(
      'tr[data-group-key="done"][data-drop-target]',
    ) as HTMLElement | null;
    expect(highlighted).toBeTruthy();
    const headerAfterDrag = document.querySelector<HTMLElement>(
      'tr[data-group-key="done"]',
    )!;
    elementsAtPoint = [headerAfterDrag];
    dropRow(y);

    expect(rows()[0].values.status).toBe("done");
    expect(groupRowIds("done")).toEqual(["r1"]);
  });

  it("moves a row across groups while sorted, but does not reorder within a group", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          groupBy: "status",
          sorts: [{ columnId: "name", direction: "asc" }],
        }),
      );
    });

    stubRowRects();
    const sameGroupTarget = document.querySelector<HTMLElement>(
      'tr[data-row-id="r1"]',
    )!;
    const sameY = sameGroupTarget.getBoundingClientRect().bottom - 2;
    startRowDrag("r1", sameGroupTarget, sameY);
    dropRow(sameY);
    expect(tableView().cardOrder).toEqual({});
    expect(rows()[0].values.status).toBe("todo");

    stubRowRects();
    const target = document.querySelector<HTMLElement>(
      'tr[data-row-id="r2"]',
    )!;
    const y = target.getBoundingClientRect().top + 4;
    startRowDrag("r1", target, y);
    dropRow(y);
    expect(rows()[0].values.status).toBe("done");
  });

  it("reorders ungrouped rows by dragging", async () => {
    renderEditor();
    await screen.findByText("Write spec");

    stubRowRects();
    const target = document.querySelector<HTMLElement>(
      'tr[data-row-id="r2"]',
    )!;
    const y = target.getBoundingClientRect().bottom - 2;
    startRowDrag("r1", target, y);
    const dragged = document.querySelector(
      'tr[data-row-id="r1"][data-dragging]',
    );
    expect(dragged).toBeTruthy();
    dropRow(y);

    expect(rows().map((row) => row.id)).toEqual(["r2", "r1", "r3"]);
  });

  it("lays a board out horizontally, one row of cards per group", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    act(() => {
      editor!.commands.command(({ tr }) => {
        updateDatabaseView(tr, 0, "k", { orientation: "horizontal" });
        return true;
      });
    });
    const board = document.querySelector("[data-orientation]") as HTMLElement;
    expect(board.dataset.orientation).toBe("horizontal");
    expect(
      board.querySelector('[data-lane-key="todo"] [data-card-id="r1"]'),
    ).toBeTruthy();
  });

  it("renames the active view in place on double-click", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    fireEvent.doubleClick(screen.getByText("Grid"));
    const input = screen.getByDisplayValue("Grid");
    fireEvent.change(input, { target: { value: "All tasks" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("dialog")).toBeNull();
    const view = editor!.state.doc
      .child(0)
      .attrs.views.find((v: any) => v.id === "t");
    expect(view.name).toBe("All tasks");
  });

  it("only shows members someone is assigned to as board groups", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    act(() => {
      editor!.commands.command(({ tr }) => {
        updateDatabaseView(tr, 0, "k", { groupBy: "owner" });
        return true;
      });
    });
    const lanes = [...document.querySelectorAll("[data-lane-key]")].map(
      (lane) => (lane as HTMLElement).dataset.laneKey,
    );
    expect(lanes).toEqual(["u1", "u2"]);
  });

  it("shows documents the viewer can see, and only a lock for the others", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    await waitFor(() =>
      expect(document.querySelector('a[data-page-id="p1"]')?.textContent).toBe(
        "Spec",
      ),
    );
    const link = document.querySelector('a[data-page-id="p1"]')!;
    expect(link.getAttribute("href")).toBe("/s/eng/p/spec-abc");
    const hidden = document.querySelector('[data-page-id="p2"]')!;
    expect(hidden.hasAttribute("data-unavailable")).toBe(true);
    expect(hidden.tagName).not.toBe("A");
    expect(hidden.textContent).toBe("No acces…");
  });

  it("clamps member names to three and document titles to four CJK characters", () => {
    expect(clampText("张三丰", 3)).toBe("张三丰");
    expect(clampText("欧阳娜娜", 3)).toBe("欧阳娜…");
    expect(clampText("产品需求文档", 4)).toBe("产品需求…");
    expect(clampText("Annabel", 3)).toBe("Annabe…");
  });

  it("lists only the viewer's rows in the Mine view", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Me"));
    expect(await screen.findByText("Write spec")).toBeTruthy();
    expect(screen.getByText("Ship it")).toBeTruthy();
    expect(screen.queryByText("Not mine")).toBeNull();
    fireEvent.click(screen.getByLabelText("New row"));
    expect(rows().at(-1)!.values.owner).toEqual(["u1"]);
  });

  it("lays the timeline out by the dates that have rows, undated last", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Plan"));
    const dates = [...document.querySelectorAll("[data-timeline-date]")].map(
      (node) => (node as HTMLElement).dataset.timelineDate,
    );
    expect(dates).toEqual(["2026-11-03"]);
    const dated = document.querySelector('[data-timeline-date="2026-11-03"]')!;
    expect(within(dated as HTMLElement).getByText("Ship it")).toBeTruthy();
    expect(screen.getByText("Unassigned (2)")).toBeTruthy();
  });

  it("replaces the row Expand button with More and moves it to the gutter when row numbers are off", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const table = document.querySelector("table")!;
    expect(within(table).queryAllByLabelText("Expand")).toHaveLength(0);
    const moreIn = (cell: number) =>
      [...document.querySelectorAll("tr[data-row-id]")].filter((row) =>
        row.children[cell]?.querySelector('[aria-label="More"]'),
      );
    expect(moreIn(0)).toHaveLength(0);
    expect(moreIn(1)).toHaveLength(3);
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { showRowNumbers: false }),
      );
    });
    expect(moreIn(0)).toHaveLength(3);
  });

  it("labels every card field with its icon and name", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    act(() => {
      editor!.commands.command(({ tr }) => {
        setDatabaseCellValue(tr, 0, "r1", "due", "2026-11-03");
        return true;
      });
    });
    const card = document.querySelector('[data-card-id="r1"]') as HTMLElement;
    const names = [...card.querySelectorAll("span[title]")]
      .filter((label) => !label.closest("[data-field]"))
      .map((label) => label.textContent);
    expect(names).toEqual(["Due", "Owner", "Doc"]);
    expect(within(card).getByText("Ann")).toBeTruthy();
  });

  it("shows progress as a colored bar and edits it with the number box or the slider", async () => {
    renderEditor();
    const done = (await screen.findByText("Ship it"))
      .closest("tr")!
      .querySelector('td[data-type="progress"]')!;
    expect(done.textContent).toBe("100%");
    expect(
      (done.querySelector("[style]") as HTMLElement).style.getPropertyValue(
        "--progress-color",
      ),
    ).toContain("green");

    const cell = screen
      .getByText("Write spec")
      .closest("tr")!
      .querySelector('td[data-type="progress"]')!;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.keyDown(cell.closest("[data-db-focus]")!, { key: "7" });
    const input = await screen.findByDisplayValue("7%");
    fireEvent.change(input, { target: { value: "45%" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(rows()[0].values.progress).toBe(45);

    fireEvent.doubleClick(cell);
    const slider = await screen.findByRole("slider");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(screen.getByDisplayValue("46%")).toBeTruthy();
    fireEvent.keyDown(slider, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("slider")).toBeNull());
    expect(rows()[0].values.progress).toBe(45);

    fireEvent.doubleClick(cell);
    fireEvent.keyDown(await screen.findByRole("slider"), { key: "ArrowLeft" });
    fireEvent.click(screen.getByText("Confirm"));
    await waitFor(() => expect(screen.queryByRole("slider")).toBeNull());
    expect(rows()[0].values.progress).toBe(44);
  });

  it("labels a nested filter group and drops it with its last condition", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    fireEvent.click(screen.getByText("Filter"));
    const menu = (await screen.findByText("Filter by")).parentElement!;
    fireEvent.click(within(menu).getByText("Name"));
    fireEvent.click(await screen.findByText("Add filter group"));
    const filterOf = () =>
      editor!.state.doc
        .child(0)
        .attrs.views.find((view: any) => view.id === "t").filter;
    fireEvent.click(screen.getByText("Save"));
    expect(filterOf().conditions.map((c: any) => c.type)).toEqual([
      "condition",
      "group",
    ]);
    expect(screen.getByLabelText("Delete filter group")).toBeTruthy();
    const deletes = screen.getAllByLabelText("Delete");
    fireEvent.click(deletes[deletes.length - 1]);
    fireEvent.click(screen.getByText("Save"));
    expect(filterOf().conditions.map((c: any) => c.type)).toEqual([
      "condition",
    ]);
    expect(screen.queryByLabelText("Delete filter group")).toBeNull();
  });

  it("only offers sortable fields and toggles the sort direction", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    fireEvent.click(screen.getByText("Sort"));
    fireEvent.click(
      await screen.findByPlaceholderText("Add sort; manual ordering turns off"),
    );
    const offered = (
      await screen.findAllByRole("option", { hidden: true })
    ).map((option) => option.textContent);
    expect(offered).toEqual(["Name", "Status", "Due", "Progress"]);
    fireEvent.click(screen.getByRole("option", { name: "Due", hidden: true }));
    const sortsOf = () =>
      editor!.state.doc
        .child(0)
        .attrs.views.find((view: any) => view.id === "t").sorts;
    expect(sortsOf()).toEqual([{ columnId: "due", direction: "asc" }]);
    fireEvent.click(await screen.findByText("Descending"));
    expect(sortsOf()).toEqual([{ columnId: "due", direction: "desc" }]);
  });

  it("shows a floating row action bar after selecting a cell instead of row checkboxes", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    expect(screen.queryAllByLabelText("Select row")).toHaveLength(0);
    expect(screen.queryAllByLabelText("Select all")).toHaveLength(0);
    expect(screen.queryByRole("toolbar", { name: "Row actions" })).toBeNull();

    selectCell("r1");
    const bar = screen.getByRole("toolbar", { name: "Row actions" });
    expect(bar).toBeTruthy();
    expect(
      within(bar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual([
      "Text align",
      "Clear cell",
      "Add column left",
      "Add column right",
      "Delete current column",
      "Add row above",
      "Add row below",
      "Delete current row",
      "Move row up",
      "Move row down",
      "Open details",
    ]);
    expect(
      (within(bar).getByLabelText("Delete current column") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (within(bar).getByLabelText("Add column left") as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    pressEscape();
    expect(
      screen.queryByRole("toolbar", { name: "Row actions" }),
    ).toBeNull();
  });

  it("adds a column-menu sort to the sort list and flips it from the header arrow", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const sortsOf = () =>
      editor!.state.doc
        .child(0)
        .attrs.views.find((view: any) => view.id === "t").sorts;
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          sorts: [{ columnId: "due", direction: "asc" }],
        }),
      );
    });
    const header = document.querySelector('th[data-column-id="status"]')!;
    fireEvent.contextMenu(header.querySelector("button")!);
    fireEvent.click(await screen.findByText("Sort descending"));
    expect(sortsOf()).toEqual([
      { columnId: "due", direction: "asc" },
      { columnId: "status", direction: "desc" },
    ]);
    const toggle = within(
      document.querySelector('th[data-column-id="status"]') as HTMLElement,
    ).getByLabelText("Toggle sort direction");
    fireEvent.click(toggle);
    expect(sortsOf()[1]).toEqual({ columnId: "status", direction: "asc" });
    expect(
      document.querySelector(
        'th[data-column-id="name"] [aria-label="Toggle sort direction"]',
      ),
    ).toBeNull();
  });

  it("hides sort controls while reading and keeps the saved row order", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          sorts: [{ columnId: "name", direction: "asc" }],
        }),
      );
    });
    expect(await screen.findByLabelText("Toggle sort direction")).toBeTruthy();

    act(() => editor!.setEditable(false));
    expect(screen.queryByLabelText("Toggle sort direction")).toBeNull();
    expect(screen.queryByText("1 sorts")).toBeNull();
    expect(document.querySelector("th[data-sorted]")).toBeNull();
    expect(
      Array.from(document.querySelectorAll("tr[data-row-id]"), (row) =>
        row.getAttribute("data-row-id"),
      ),
    ).toEqual(["r3", "r2", "r1"]);

    act(() => editor!.setEditable(true));
    expect(screen.getByLabelText("Toggle sort direction")).toBeTruthy();
  });

  it("picks filter options from a checkbox list and clears them with one button", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    fireEvent.click(screen.getByText("Filter"));
    const menu = (await screen.findByText("Filter by")).parentElement!;
    fireEvent.click(within(menu).getByText("Status"));
    const filterOf = () =>
      editor!.state.doc
        .child(0)
        .attrs.views.find((view: any) => view.id === "t").filter;
    fireEvent.click(await screen.findByText("Options"));
    fireEvent.click(
      await screen.findByRole("option", { name: "To do", hidden: true }),
    );
    fireEvent.click(screen.getByRole("option", { name: "Done", hidden: true }));
    expect(screen.getByTitle("To do, Done")).toBeTruthy();
    expect(screen.getAllByLabelText("Clear")).toHaveLength(1);
    const arrow = screen.getByLabelText("Collapse");
    expect(arrow.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(arrow);
    expect(arrow.getAttribute("aria-expanded")).toBe("false");
    expect(arrow.getAttribute("aria-label")).toBe("Expand");
    fireEvent.click(screen.getByText("Save"));
    expect(filterOf().conditions[0].value).toEqual(["todo", "done"]);
    fireEvent.click(screen.getByLabelText("Clear"));
    fireEvent.click(screen.getByText("Save"));
    expect(filterOf().conditions[0].value).toEqual([]);
  });

  it("opens the fields panel from the toolbar with a count and whole-row dragging", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const fieldsButton = screen.getByRole("button", { name: "Fields 6/6" });
    fireEvent.click(fieldsButton);
    expect(await screen.findByText("Show all")).toBeTruthy();
    expect(screen.getByText("6 shown")).toBeTruthy();
    const rowsInPanel = [
      ...document.querySelectorAll<HTMLElement>("[data-sort-item]"),
    ];
    expect(rowsInPanel.length).toBe(5);
    expect(
      rowsInPanel.every((item) => item.hasAttribute("data-draggable")),
    ).toBe(true);
    expect(
      rowsInPanel.every((item) => !item.querySelector('[class*="grip"]')),
    ).toBe(true);
    fireEvent.click(within(rowsInPanel[0]).getByLabelText("Hide"));
    expect(
      screen.getByRole("button", { name: "Fields 5/6" }),
    ).toBeTruthy();
    expect(screen.getByText("5 shown")).toBeTruthy();
  });

  it("lays every view setting out as one label-and-control row", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const labels = () =>
      [...document.querySelectorAll('[class*="optionRow"]')]
        .map(
          (element) =>
            element.querySelector('[class*="optionLabel"]')?.textContent,
        )
        .filter(Boolean);
    fireEvent.click(screen.getByLabelText("View settings"));
    await screen.findByText("Row height");
    expect(labels()).toEqual(
      expect.arrayContaining([
        "Row height",
        "View alignment",
        "Cell alignment",
        "Delete view",
      ]),
    );
    expect(labels()).not.toContain("Properties");
    expect(labels()).not.toContain("Group by");
    expect(labels()).not.toContain("Hide empty groups");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    fireEvent.click(await screen.findByLabelText("Hide empty groups"));
    expect(
      editor!.state.doc.child(0).attrs.views.find((v: any) => v.id === "t")
        .hideEmptyGroups,
    ).toBe(true);
  });

  it("uses left/center/right controls in view settings and duplicates the view", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    fireEvent.click(screen.getByLabelText("View settings"));
    await screen.findByText("Row height");

    const viewRow = screen.getByText("View alignment").parentElement!;
    fireEvent.click(within(viewRow).getByText("Center"));
    expect(
      editor!.state.doc
        .child(0)
        .attrs.views.find((v: any) => v.id === "t").align,
    ).toBe("center");

    const cellRow = screen.getByText("Cell alignment").parentElement!;
    fireEvent.click(within(cellRow).getByText("Right"));
    expect(
      editor!.state.doc
        .child(0)
        .attrs.views.find((v: any) => v.id === "t")
        .columns.every((entry: any) => entry.align === "right"),
    ).toBe(true);

    const before = editor!.state.doc.child(0).attrs.views.length;
    fireEvent.click(screen.getByText("Duplicate view"));
    const views = editor!.state.doc.child(0).attrs.views;
    expect(views).toHaveLength(before + 1);
    const copy = views[views.length - 1];
    expect(copy.name).toBe("Grid copy");
    expect(copy.type).toBe("table");
    expect(copy.columns).toEqual(
      views.find((v: any) => v.id === "t").columns,
    );
    expect(localStorage.getItem("akasha.database.view.db1")).toBe(copy.id);
  });

  it("groups from the toolbar button next to Sort", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const groupByOf = () =>
      editor!.state.doc.child(0).attrs.views.find((v: any) => v.id === "t")
        .groupBy;
    const toolbarButtons = [
      ...document.querySelectorAll<HTMLElement>('[class*="toolbar"] button'),
    ].map((button) => button.textContent);
    const sortAt = toolbarButtons.indexOf("Sort");
    expect(toolbarButtons[sortAt + 1]).toBe("Grouping");
    fireEvent.click(screen.getByText("Grouping"));
    const menu = (await screen.findByText("Group by")).parentElement!;
    const none = within(menu).getByText("None");
    expect(none.closest("button")?.querySelector("svg")).toBeTruthy();
    fireEvent.click(within(menu).getByText("Status"));
    expect(groupByOf()).toBe("status");
    fireEvent.click(screen.getByText("Group: Status"));
    fireEvent.click(
      within((await screen.findByText("Group by")).parentElement!).getByText(
        "None",
      ),
    );
    expect(groupByOf()).toBe(null);
  });

  it("filters rows with the search box", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    fireEvent.click(screen.getByLabelText("Search"));
    const input = screen.getByPlaceholderText("Search");
    await act(async () => {
      fireEvent.change(input, { target: { value: "ship" } });
    });
    expect(screen.queryByText("Write spec")).toBeNull();
    expect(document.querySelector("mark")?.textContent).toBe("Ship");
  });

  it("pastes a block of tab-separated cells, creating rows past the end", async () => {
    renderEditor();
    const cell = (await screen.findByText("Not mine")).closest("td")!;
    fireEvent.mouseDown(cell, { button: 0 });
    const sink = document.querySelector("textarea[aria-hidden]")!;
    fireEvent.paste(sink, {
      clipboardData: { getData: () => "Third\tDone\nFourth\tBlocked" },
    });
    const all = rows();
    expect(all).toHaveLength(4);
    expect(all[2].values).toMatchObject({ name: "Third", status: "done" });
    expect(all[3].values.name).toBe("Fourth");
    const status = editor!.state.doc
      .child(0)
      .attrs.columns.find((column: any) => column.id === "status");
    expect(status.options.map((option: any) => option.name)).toContain(
      "Blocked",
    );
  });

  it("deletes a row from its floating action bar", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    selectCell("r1");
    fireEvent.click(screen.getByLabelText("Delete current row"));
    expect(rows().map((row) => row.id)).toEqual(["r2", "r3"]);
    expect(screen.queryByRole("toolbar", { name: "Row actions" })).toBeNull();
  });

  it("moves a row up and down one step and clears its values from its action bar", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const names = () => rows().map((row) => row.values.name);

    selectCell("r2");
    fireEvent.click(screen.getByLabelText("Move row up"));
    expect(names()).toEqual(["Ship it", "Write spec", "Not mine"]);

    expect(
      (screen.getByLabelText("Move row up") as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByLabelText("Move row down"));
    expect(names()).toEqual(["Write spec", "Ship it", "Not mine"]);

    fireEvent.click(screen.getByLabelText("Move row down"));
    expect(names()).toEqual(["Write spec", "Not mine", "Ship it"]);

    expect(
      (screen.getByLabelText("Move row down") as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByLabelText("Clear cell"));
    expect(rows()[2].values).toMatchObject({ name: "", status: "done" });
  });

  it("inserts a row above or below a row from its action bar", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const ids = () => rows().map((row) => row.id);
    const [first, second, third] = ids();

    selectCell(second);
    fireEvent.click(screen.getByLabelText("Add row above"));
    expect(ids()).toHaveLength(4);
    expect(ids()[0]).toBe(first);
    expect(ids()[2]).toBe(second);

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    selectCell(second);
    fireEvent.click(screen.getByLabelText("Add row below"));
    expect(ids()).toHaveLength(5);
    expect(ids()[2]).toBe(second);
    expect(ids()[4]).toBe(third);
  });

  it("inserts a row above or below within its group", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    selectCell("r1");
    fireEvent.click(screen.getByLabelText("Move row down"));
    expect(groupRowIds("todo")).toEqual(["r3", "r1"]);

    selectCell("r1");
    fireEvent.click(screen.getByLabelText("Add row above"));
    const insertedAbove = groupRowIds("todo")[1];
    expect(groupRowIds("todo")).toEqual(["r3", insertedAbove, "r1"]);
    expect(rows().find((row) => row.id === insertedAbove)?.values.status).toBe(
      "todo",
    );

    pressEscape();
    selectCell("r3");
    fireEvent.click(screen.getByLabelText("Add row below"));
    const insertedBelow = groupRowIds("todo")[1];
    expect(groupRowIds("todo")).toEqual([
      "r3",
      insertedBelow,
      insertedAbove,
      "r1",
    ]);
  });

  it("inserts a row from the action bar without scrolling the page", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView);
    scrollIntoView.mockClear();
    selectCell("r2");
    focus.mockClear();
    fireEvent.click(screen.getByLabelText("Add row above"));
    const input = document.activeElement as HTMLElement;
    expect(["INPUT", "TEXTAREA"]).toContain(input.tagName);
    const calls = focus.mock.calls.filter(
      (_, i) => focus.mock.contexts[i] === input,
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const [options] of calls) {
      expect(options).toEqual({ preventScroll: true });
    }
    expect(scrollIntoView).not.toHaveBeenCalled();
    focus.mockRestore();
  });

  it("moves rows up and down within a group from the action bar and row menu", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    expect(groupRowIds("todo")).toEqual(["r1", "r3"]);

    selectCell("r1");
    const moveUp = () => screen.getByLabelText("Move row up") as HTMLButtonElement;
    const moveDown = () =>
      screen.getByLabelText("Move row down") as HTMLButtonElement;
    expect(moveUp().disabled).toBe(true);
    expect(moveDown().disabled).toBe(false);

    fireEvent.click(moveDown());
    expect(groupRowIds("todo")).toEqual(["r3", "r1"]);
    expect(tableView().cardOrder.todo).toEqual(["r3", "r1"]);
    expect(moveUp().disabled).toBe(false);
    expect(moveDown().disabled).toBe(true);

    fireEvent.click(moveUp());
    expect(groupRowIds("todo")).toEqual(["r1", "r3"]);

    const more = document.querySelector<HTMLElement>(
      'tr[data-row-id="r3"] [aria-label="More"]',
    )!;
    fireEvent.click(more);
    fireEvent.click(await screen.findByText("Move row up"));
    expect(groupRowIds("todo")).toEqual(["r3", "r1"]);
  });

  it("blocks moving a row from its action bar while the view is sorted", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          sorts: [{ columnId: "name", direction: "asc" }],
        }),
      );
    });
    selectCell("r1");
    expect(
      (screen.getByLabelText("Move row up") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByLabelText("Move row down") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("previews a filter draft and saves it, or adds it as a new view", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const view = (id: string) =>
      editor!.state.doc
        .child(0)
        .attrs.views.find((item: any) => item.id === id);
    fireEvent.click(screen.getByText("Filter"));
    const menu = (await screen.findByText("Filter by")).parentElement!;
    fireEvent.click(within(menu).getByText("Status"));
    fireEvent.click(await screen.findByText("Options"));
    fireEvent.click(
      await screen.findByRole("option", { name: "Done", hidden: true }),
    );
    expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(1);
    expect(view("t").filter.conditions).toEqual([]);
    const actionRow = screen
      .getByText("Add filter")
      .closest('[class*="filterActions"]') as HTMLElement;
    for (const label of [
      "Add filter group",
      "Clear filters",
      "Add as new view",
      "Save",
    ])
      expect(within(actionRow).getByText(label)).toBeTruthy();
    fireEvent.click(screen.getByText("Save"));
    expect(view("t").filter.conditions[0].value).toEqual(["done"]);
    expect(screen.getByText("Save").closest("button")!.disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Clear"));
    expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(3);
    const before = editor!.state.doc.child(0).attrs.views.length;
    fireEvent.click(screen.getByText("Add as new view"));
    const views = editor!.state.doc.child(0).attrs.views;
    expect(views).toHaveLength(before + 1);
    expect(views[views.length - 1]).toMatchObject({
      name: "Grid (filtered)",
      type: "table",
    });
    expect(views[views.length - 1].filter.conditions[0].value).toEqual([]);
    expect(view("t").filter.conditions[0].value).toEqual(["done"]);
  });

  it.each(["deleted", "changed to a number"] as const)(
    "keeps valid draft filters when a referenced column is %s",
    async (change) => {
      renderEditor();
      await screen.findByText("Write spec");
      fireEvent.click(screen.getByText("Filter"));
      const menu = (await screen.findByText("Filter by")).parentElement!;
      fireEvent.click(within(menu).getByText("Status"));
      fireEvent.click(await screen.findByText("Options"));
      fireEvent.click(
        await screen.findByRole("option", { name: "Done", hidden: true }),
      );
      fireEvent.click(screen.getByLabelText("Collapse"));
      fireEvent.click(screen.getByText("Add filter"));
      const value = screen.getByPlaceholderText("Value");
      fireEvent.change(value, { target: { value: "Ship" } });
      fireEvent.blur(value);
      expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(1);

      act(() => {
        const tr = editor!.state.tr;
        editor!.view.dispatch(
          change === "deleted"
            ? deleteDatabaseColumn(tr, 0, "status")
            : changeDatabaseColumnType(tr, 0, "status", "number"),
        );
      });

      expect(screen.getByDisplayValue("Ship")).toBeTruthy();
      expect(screen.getByDisplayValue("Name")).toBeTruthy();
      expect(screen.queryByDisplayValue("Status")).toBeNull();
      expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(1);
      expect(screen.getByText("Ship it")).toBeTruthy();
      fireEvent.click(screen.getByText("Save"));
      expect(
        editor!.state.doc
          .child(0)
          .attrs.views.find((view: any) => view.id === "t").filter.conditions,
      ).toEqual([
        { type: "condition", columnId: "name", op: "contains", value: "Ship" },
      ]);
    },
  );

  it("clears every filter condition from the panel and saves the empty filter", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          filter: {
            type: "group",
            mode: "and",
            conditions: [
              {
                type: "condition",
                columnId: "status",
                op: "isAnyOf",
                value: ["done"],
              },
            ],
          },
        }),
      );
    });
    expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(1);
    fireEvent.click(screen.getByText("1 filters"));
    fireEvent.click(await screen.findByText("Clear filters"));
    expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(3);
    expect(await screen.findByText("Filter by")).toBeTruthy();
    expect(screen.getByText("Clear filters").closest("button")!.disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByText("Save"));
    expect(
      editor!.state.doc.child(0).attrs.views.find((v: any) => v.id === "t")
        .filter.conditions,
    ).toEqual([]);
  });

  it("clears or cancels a selected range of cells from its bar", async () => {
    renderEditor();
    const first = (await screen.findByText("Write spec")).closest("td")!;
    const last = screen.getByText("Not mine").closest("td")!;
    fireEvent.mouseDown(first, { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(last, { button: 0, shiftKey: true });
    expect(screen.getByText("3 cells selected")).toBeTruthy();
    const rangeBar = screen.getByRole("toolbar", { name: "Range actions" });
    expect(
      within(rangeBar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual([
      "Text align",
      "Clear cells",
      "Delete rows",
      "Delete columns",
      "Cancel",
    ]);
    fireEvent.click(within(rangeBar).getByLabelText("Cancel"));
    expect(screen.queryByText("3 cells selected")).toBeNull();
    expect(document.querySelector("[data-in-range]")).toBeNull();

    fireEvent.mouseDown(first, { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(last, { button: 0, shiftKey: true });
    fireEvent.click(screen.getByLabelText("Clear cells"));
    expect(rows().map((row) => row.values.name)).toEqual(["", "", ""]);
    expect(rows()[0].values.status).toBe("todo");
  });

  it("renders the database title as selectable text only while reading", async () => {
    renderEditor();
    await screen.findByDisplayValue("Tasks");
    act(() => editor!.setEditable(false));
    expect(screen.queryByDisplayValue("Tasks")).toBeNull();
    const title = screen.getByText("Tasks");
    expect(fireEvent.mouseDown(title)).toBe(true);
    expect(title.tabIndex).toBe(-1);

    act(() => editor!.setEditable(true));
    const input = screen.getByDisplayValue("Tasks");
    fireEvent.change(input, { target: { value: "Projects" } });
    fireEvent.blur(input);
    act(() => editor!.setEditable(false));
    expect(screen.getByText("Projects")).toBeTruthy();
  });

  it("offers no row menu while reading, only Expand", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.setEditable(false);
    });
    await waitFor(() =>
      expect(screen.queryAllByLabelText("More")).toHaveLength(0),
    );
    expect(screen.queryAllByLabelText("Select row")).toHaveLength(0);
    selectCell("r1");
    expect(screen.queryByRole("toolbar", { name: "Row actions" })).toBeNull();
    expect(screen.getAllByLabelText("Expand").length).toBeGreaterThan(0);
  });

  it("shows 50 rows at first and the rest on Load more", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.commands.command(({ tr }) => {
        for (let i = 0; i < 55; i++)
          insertDatabaseRow(tr, 0, { values: { name: `Row ${i}` } });
        return true;
      });
    });
    expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(50);
    fireEvent.click(screen.getByText("Load more (8 remaining)"));
    expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(58);
  });

  it("saves task list width per timeline and keeps read-only resizing local", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Gantt"));
    const divider = screen.getByRole("separator", { name: "Name" });
    const savedWidth = (viewId: string) =>
      editor!.state.doc
        .child(0)
        .attrs.views.find((view: any) => view.id === viewId)
        .columns.find((column: any) => column.id === "name").width;
    expect(divider.getAttribute("aria-valuenow")).toBe("220");
    fireEvent.keyDown(divider, { key: "ArrowRight" });
    expect(savedWidth("g")).toBe(230);
    expect(savedWidth("t")).toBeNull();

    act(() => editor!.setEditable(false));
    fireEvent.keyDown(divider, { key: "ArrowLeft" });
    expect(divider.getAttribute("aria-valuenow")).toBe("220");
    expect(savedWidth("g")).toBe(230);
    fireEvent.click(screen.getByText("Grid"));
    fireEvent.click(screen.getByText("Gantt"));
    expect(
      screen
        .getByRole("separator", { name: "Name" })
        .getAttribute("aria-valuenow"),
    ).toBe("230");
  });

  it("keeps the full task name available when the timeline label is truncated", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Gantt"));
    const title = "A long task name ".repeat(12).trim();
    act(() => {
      editor!.view.dispatch(
        setDatabaseCellValue(editor!.state.tr, 0, "r1", "name", title),
      );
    });
    const task = screen.getByRole("button", { name: title });
    expect(task.title).toBe(title);
    expect(within(task).getByText(title).tagName).toBe("SPAN");
  });

  it("draws timeline bars and schedules an undated row by clicking its track", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Gantt"));
    const bars = [...document.querySelectorAll('[role="button"][title]')];
    expect(bars.map((bar) => bar.getAttribute("title"))).toEqual([
      expect.stringContaining("Ship it"),
    ]);
    const label = screen.getByText("Write spec").closest("button")!;
    const track = label.nextElementSibling as HTMLElement;
    fireEvent.click(track, { clientX: 0 });
    expect(rows()[0].values.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("collapses a kanban group into a strip and expands it again", async () => {
    renderEditor();
    fireEvent.click(await screen.findByText("Board"));
    const lane = document.querySelector(
      '[data-lane-key="done"]',
    ) as HTMLElement;
    fireEvent.click(within(lane).getAllByLabelText("More")[0]);
    fireEvent.click(await screen.findByText("Collapse group"));
    const view = () =>
      editor!.state.doc.child(0).attrs.views.find((v: any) => v.id === "k");
    expect(view().collapsedGroups).toEqual(["done"]);
    fireEvent.click(screen.getByTitle("Expand group"));
    expect(view().collapsedGroups).toEqual([]);
  });

  it("commits a title draft before closing the side peek from outside", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    selectCell("r1");
    fireEvent.click(screen.getByLabelText("Open details"));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByDisplayValue(
      "Write spec",
    ) as HTMLTextAreaElement;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "Updated title" } });
    fireEvent.pointerDown(document.body);
    expect(rows()[0].values.name).toBe("Updated title");
    expect(screen.queryByDisplayValue("Updated title")).toBeNull();
  });

  it("discards a title draft on Escape even when the side peek is later closed", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    selectCell("r1");
    fireEvent.click(screen.getByLabelText("Open details"));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByDisplayValue(
      "Write spec",
    ) as HTMLTextAreaElement;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "Discard this" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(rows()[0].values.name).toBe("Write spec");
    expect(within(dialog).getByDisplayValue("Write spec")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(rows()[0].values.name).toBe("Write spec");
  });

  it("lets a read-only viewer expand a group without changing shared configuration", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "k", {
          collapsedGroups: ["done"],
        }),
      );
      editor!.setEditable(false);
    });
    fireEvent.click(screen.getByText("Board"));
    expect(screen.queryByText("Ship it")).toBeNull();
    const before = editor!.getJSON();
    fireEvent.click(await screen.findByTitle("Expand group"));
    expect(screen.getByText("Ship it")).toBeTruthy();
    expect(editor!.getJSON()).toEqual(before);
  });
  const viewColumns = (viewId = "t") =>
    editor!.state.doc
      .child(0)
      .attrs.views.find((view: any) => view.id === viewId).columns;

  it("does not outline the anchor cell while multiple cells are selected", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const first = document.querySelector<HTMLElement>(
      'tr[data-row-id="r1"] td[data-column-id="name"]',
    )!;
    const last = document.querySelector<HTMLElement>(
      'tr[data-row-id="r1"] td[data-column-id="status"]',
    )!;
    fireEvent.mouseDown(first, { button: 0 });
    fireEvent.mouseUp(window);
    expect(first.hasAttribute("data-selected")).toBe(true);
    fireEvent.mouseDown(last, { button: 0, shiftKey: true });
    expect(first.hasAttribute("data-selected")).toBe(false);
    expect(last.hasAttribute("data-selected")).toBe(false);
    expect(first.hasAttribute("data-in-range")).toBe(true);
    expect(last.hasAttribute("data-in-range")).toBe(true);
  });

  it("clears the database selection when the editor gains focus", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const first = document.querySelector<HTMLElement>(
      'tr[data-row-id="r1"] td[data-column-id="name"]',
    )!;
    const last = document.querySelector<HTMLElement>(
      'tr[data-row-id="r2"] td[data-column-id="name"]',
    )!;
    fireEvent.mouseDown(first, { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(last, { button: 0, shiftKey: true });
    expect(screen.getByText("2 cells selected")).toBeTruthy();
    act(() => {
      editor!.commands.focus();
    });
    await waitFor(() =>
      expect(screen.queryByText("2 cells selected")).toBeNull(),
    );
    expect(document.querySelector("[data-in-range]")).toBeNull();
  });

  it("aligns only the selected cell from the single-cell toolbar", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    selectCell("r1", "status");
    fireEvent.click(screen.getByLabelText("Text align"));
    const alignPopover = await waitFor(() => {
      const popover = document.querySelector<HTMLElement>(
        "[data-text-align-popover]",
      );
      expect(popover).toBeTruthy();
      return popover!;
    });
    fireEvent.click(within(alignPopover).getByText("Align center"));
    const view = tableView();
    expect(view.cellAligns.r1.status).toBe("center");
    expect(view.cellAligns.r2?.status).toBeUndefined();
    expect(view.cellAligns.r1?.name).toBeUndefined();
    expect(
      view.columns.find((entry: any) => entry.id === "status").align,
    ).toBeNull();
    expect(
      document.querySelector(
        'tr[data-row-id="r1"] td[data-column-id="status"]',
      )?.getAttribute("data-align"),
    ).toBe("center");
    expect(
      document.querySelector(
        'tr[data-row-id="r2"] td[data-column-id="status"]',
      )?.getAttribute("data-align"),
    ).toBe("left");
  });

  it("removes deleted column overrides from cell alignments", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          cellAligns: { r1: { status: "right", name: "center" } },
        }),
      );
    });
    act(() => {
      editor!.view.dispatch(
        deleteDatabaseColumn(editor!.state.tr, 0, "status"),
      );
    });
    expect(tableView().cellAligns).toEqual({ r1: { name: "center" } });
  });

  it("removes deleted row overrides from cell alignments and card order", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          cellAligns: {
            r1: { status: "right" },
            r2: { status: "center", name: "center" },
          },
          cardOrder: { todo: ["r1", "r2"], done: ["r2"] },
        }),
      );
    });
    act(() => {
      editor!.view.dispatch(deleteDatabaseRow(editor!.state.tr, 0, "r2"));
    });
    expect(tableView().cellAligns).toEqual({ r1: { status: "right" } });
    expect(tableView().cardOrder).toEqual({ todo: ["r1"] });
    expect(rows().map((row) => row.id)).toEqual(["r1", "r3"]);
  });

  it("clears only the selected cell from the single-cell toolbar", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    selectCell("r1", "name");
    fireEvent.click(screen.getByLabelText("Clear cell"));
    expect(rows()[0].values.name).toBe("");
    expect(rows()[0].values.status).toBe("todo");
    expect(rows()[1].values.name).toBe("Ship it");
  });

  it("adds columns left and right of the selection and deletes the selected column", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    selectCell("r1", "status");
    fireEvent.click(screen.getByLabelText("Add column left"));
    let ids = viewColumns().map((entry: any) => entry.id);
    const statusIndex = ids.indexOf("status");
    expect(statusIndex).toBeGreaterThan(0);
    const leftId = ids[statusIndex - 1];
    expect(editor!.state.doc.child(0).attrs.columns.some((c: any) => c.id === leftId)).toBe(true);

    fireEvent.click(screen.getByLabelText("Add column right"));
    ids = viewColumns().map((entry: any) => entry.id);
    const rightId = ids[ids.indexOf("status") + 1];
    expect(editor!.state.doc.child(0).attrs.columns.some((c: any) => c.id === rightId)).toBe(true);

    selectCell("r1", "status");
    fireEvent.click(screen.getByLabelText("Delete current column"));
    expect(
      editor!.state.doc.child(0).attrs.columns.some((c: any) => c.id === "status"),
    ).toBe(false);
    expect(
      viewColumns().some((entry: any) => entry.id === "status"),
    ).toBe(false);
    expect(screen.queryByRole("toolbar", { name: "Row actions" })).toBeNull();
  });

  it("duplicates a row from its More menu", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const rowMore = () =>
      document.querySelector<HTMLElement>(
        'tr[data-row-id="r1"] [aria-label="More"]',
      )!;
    fireEvent.click(rowMore());
    fireEvent.click(await screen.findByText("Copy row"));
    expect(rows()).toHaveLength(4);
    expect(rows()[0].id).toBe("r1");
    expect(rows()[1].id).not.toBe("r1");
    expect(rows()[1].values).toMatchObject({
      name: "Write spec",
      status: "todo",
      owner: ["u1"],
      doc: ["p1"],
    });
    expect(rows()[2].id).toBe("r2");
  });

  it("moves a row to another group from its More menu", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    const rowMore = () =>
      document.querySelector<HTMLElement>(
        'tr[data-row-id="r1"] [aria-label="More"]',
      )!;
    fireEvent.click(rowMore());
    const moveGroup = await screen.findByRole("menuitem", {
      name: "Move to group",
    });
    fireEvent.mouseEnter(moveGroup);
    fireEvent.mouseOver(moveGroup);
    const doneItem = await waitFor(() => {
      const item = [
        ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
      ].find((entry) => entry.textContent === "Done");
      expect(item).toBeTruthy();
      return item!;
    });
    fireEvent.click(doneItem);
    expect(rows()[0].values.status).toBe("done");
    expect(tableView().cardOrder.done).toEqual(["r2", "r1"]);
    expect(groupRowIds("done")).toEqual(["r2", "r1"]);
  });

  it("aligns columns and deletes the selected rows or columns from the range toolbar", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const nameCell = (await screen.findByText("Write spec")).closest("td")!;
    const statusCell = document.querySelector(
      'tr[data-row-id="r1"] td[data-column-id="status"]',
    ) as HTMLElement;
    fireEvent.mouseDown(nameCell, { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(statusCell, { button: 0, shiftKey: true });
    fireEvent.click(screen.getByLabelText("Text align"));
    const rangeAlignPopover = await waitFor(() => {
      const popover = document.querySelector<HTMLElement>(
        "[data-text-align-popover]",
      );
      expect(popover).toBeTruthy();
      return popover!;
    });
    fireEvent.click(within(rangeAlignPopover).getByText("Align right"));
    const alignedView = tableView();
    expect(alignedView.cellAligns.r1).toMatchObject({
      name: "right",
      status: "right",
    });
    expect(alignedView.cellAligns.r2?.name).toBeUndefined();
    expect(
      alignedView.columns.find((entry: any) => entry.id === "name").align,
    ).toBeNull();

    selectCell("r1", "status");
    fireEvent.mouseUp(window);
    const dueCell = document.querySelector(
      'tr[data-row-id="r1"] td[data-column-id="due"]',
    ) as HTMLElement;
    fireEvent.mouseDown(dueCell, { button: 0, shiftKey: true });
    fireEvent.click(screen.getByLabelText("Delete columns"));
    expect(viewColumns().some((entry: any) => entry.id === "status")).toBe(false);
    expect(viewColumns().some((entry: any) => entry.id === "due")).toBe(false);
    expect(screen.queryByRole("toolbar")).toBeNull();

    const first = (await screen.findByText("Write spec")).closest("td")!;
    const last = screen.getByText("Ship it").closest("td")!;
    fireEvent.mouseDown(first, { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(last, { button: 0, shiftKey: true });
    fireEvent.click(screen.getByLabelText("Delete rows"));
    expect(rows().map((row) => row.id)).toEqual(["r3"]);
  });

  it("shows row actions in the More menu instead of the Expand button", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    const rowMore = () =>
      document.querySelector<HTMLElement>(
        'tr[data-row-id="r1"] [aria-label="More"]',
      )!;
    fireEvent.click(rowMore());
    for (const label of [
      "Insert row above",
      "Insert row below",
      "Move row up",
      "Move row down",
      "Clear row",
      "Text alignment",
      "Delete row",
    ]) {
      expect(await screen.findByText(label)).toBeTruthy();
    }
    fireEvent.click(screen.getByText("Insert row above"));
    expect(rows()).toHaveLength(4);
    expect(rows()[1].id).toBe("r1");

    fireEvent.click(rowMore());
    fireEvent.click(await screen.findByText("Clear row"));
    expect(rows()[1].values.name).toBe("");
    expect(rows()[1].values.status).toBeNull();

    fireEvent.click(rowMore());
    fireEvent.click(await screen.findByText("Move row down"));
    expect(rows().map((row) => row.id)).toEqual([
      rows()[0].id,
      "r2",
      "r1",
      "r3",
    ]);

    fireEvent.click(rowMore());
    fireEvent.mouseEnter(await screen.findByText("Text alignment"));
    fireEvent.click(await screen.findByText("Align center"));
    const alignedView = tableView();
    expect(
      Object.values(alignedView.cellAligns.r1 ?? {}).every(
        (align) => align === "center",
      ),
    ).toBe(true);
    expect(alignedView.cellAligns.r2).toBeUndefined();
    expect(
      alignedView.columns.every((entry: any) => entry.align === null),
    ).toBe(true);

    fireEvent.click(rowMore());
    fireEvent.click(await screen.findByText("Delete row"));
    expect(rows().some((row) => row.id === "r1")).toBe(false);
  });

  it("keeps selection and row moves scoped to one group instance for multi-value fields", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        setDatabaseCellValue(editor!.state.tr, 0, "r1", "owner", ["u1", "u2"]),
      );
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "owner" }),
      );
    });
    expect(groupRowIds("u1")).toEqual(["r1", "r2"]);
    expect(groupRowIds("u2")).toEqual(["r1", "r3"]);

    const cell = document.querySelector<HTMLElement>(
      'tr[data-row-id="r1"][data-row-group="u2"] td[data-column-id="name"]',
    )!;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.mouseUp(window);

    const selectedCells = [
      ...document.querySelectorAll<HTMLElement>(
        'tr[data-row-id="r1"] td[data-selected]',
      ),
    ];
    expect(selectedCells).toHaveLength(1);
    expect(
      selectedCells[0].closest("tr")?.getAttribute("data-row-group"),
    ).toBe("u2");

    fireEvent.click(screen.getByLabelText("Move row down"));
    expect(groupRowIds("u2")).toEqual(["r3", "r1"]);
    expect(groupRowIds("u1")).toEqual(["r1", "r2"]);
    expect(tableView().cardOrder.u2).toEqual(["r3", "r1"]);
  });

  it("adds a new row to a collapsed group from its header and keeps it editable", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          cardOrder: { todo: ["r3", "r1"] },
          collapsedGroups: ["todo"],
        }),
      );
    });
    expect(groupRowIds("todo")).toEqual([]);
    const header = document.querySelector<HTMLElement>(
      'tr[data-group-key="todo"]',
    )!;
    fireEvent.click(within(header).getByLabelText("New row"));

    const created = rows().find(
      (row) => !["r1", "r2", "r3"].includes(row.id),
    )!;
    expect(created.values.status).toBe("todo");
    expect(tableView().collapsedGroups).not.toContain("todo");
    expect(tableView().cardOrder.todo).toEqual(["r3", "r1", created.id]);
    expect(groupRowIds("todo")).toEqual(["r3", "r1", created.id]);
    const createdRow = document.querySelector<HTMLElement>(
      `tr[data-row-id="${created.id}"]`,
    )!;
    expect(createdRow.dataset.rowGroup).toBe("todo");
    expect(createdRow.querySelector('td[data-editing]')).toBeTruthy();
  });

  it("keeps the saved order of filtered-out rows when adding a row to a group", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          cardOrder: { todo: ["r3", "r1"] },
          filter: {
            type: "group",
            mode: "and",
            conditions: [
              {
                type: "condition",
                columnId: "name",
                op: "notContains",
                value: "Not",
              },
            ],
          },
        }),
      );
    });
    expect(groupRowIds("todo")).toEqual(["r1"]);
    const header = document.querySelector<HTMLElement>(
      'tr[data-group-key="todo"]',
    )!;
    fireEvent.click(within(header).getByLabelText("New row"));
    const created = rows().find(
      (row) => !["r1", "r2", "r3"].includes(row.id),
    )!;
    expect(tableView().cardOrder.todo).toEqual(["r3", "r1", created.id]);
  });

  it("reveals a new group row past the initial page limit", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      const tr = editor!.state.tr;
      for (let index = 0; index < 50; index++) {
        insertDatabaseRow(tr, 0, {
          values: { name: `Bulk ${index}`, status: "todo" },
        });
      }
      editor!.view.dispatch(tr);
    });
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    expect(groupRowIds("todo")).toHaveLength(50);
    const beforeIds = new Set(rows().map((row) => row.id));
    const header = document.querySelector<HTMLElement>(
      'tr[data-group-key="todo"]',
    )!;
    fireEvent.click(within(header).getByLabelText("New row"));
    const created = rows().find((row) => !beforeIds.has(row.id))!;
    expect(groupRowIds("todo")).toContain(created.id);
    expect(
      document.querySelector(`tr[data-row-id="${created.id}"]`),
    ).toBeTruthy();
  });

  it("persists table group collapse state in the view", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    const header = () =>
      document.querySelector<HTMLElement>('tr[data-group-key="todo"]')!;
    fireEvent.click(within(header()).getByLabelText("Collapse"));
    expect(tableView().collapsedGroups).toEqual(["todo"]);
    expect(screen.queryByText("Write spec")).toBeNull();
    fireEvent.click(within(header()).getByLabelText("Expand"));
    expect(tableView().collapsedGroups).toEqual([]);
    expect(screen.getByText("Write spec")).toBeTruthy();
  });

  it("lets a read-only viewer expand a collapsed table group without changing shared configuration", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", {
          collapsedGroups: ["todo"],
        }),
      );
      editor!.setEditable(false);
    });
    expect(screen.queryByText("Write spec")).toBeNull();
    const before = editor!.getJSON();
    const header = document.querySelector<HTMLElement>(
      'tr[data-group-key="todo"]',
    )!;
    fireEvent.click(within(header).getByLabelText("Expand"));
    expect(screen.getByText("Write spec")).toBeTruthy();
    expect(editor!.getJSON()).toEqual(before);
  });

  it("removes pointer drag listeners when the table unmounts mid-drag", async () => {
    const { unmount } = renderEditor();
    await screen.findByText("Write spec");
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");
    stubRowRects();
    const grip = document.querySelector<HTMLElement>(
      'tr[data-row-id="r1"] [class*="grip"]',
    )!;
    firePointer(grip, "pointerdown", 10, 10);
    firePointer(window, "pointermove", 12, 30);
    const added = addSpy.mock.calls.filter(([type]) =>
      ["pointermove", "pointerup", "keydown"].includes(String(type)),
    );
    expect(added.length).toBeGreaterThanOrEqual(3);
    unmount();
    for (const [type, listener] of added) {
      expect(
        removeSpy.mock.calls.some(
          ([removedType, removedListener]) =>
            removedType === type && removedListener === listener,
        ),
      ).toBe(true);
    }
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it("removes range drag listeners when the table unmounts mid-selection", async () => {
    const { unmount } = renderEditor();
    await screen.findByText("Write spec");
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const cell = document.querySelector<HTMLElement>(
      'tr[data-row-id="r1"] td[data-column-id="name"]',
    )!;
    fireEvent.mouseDown(cell, { button: 0 });
    const added = addSpy.mock.calls.filter(([type]) =>
      ["mousemove", "mouseup"].includes(String(type)),
    );
    expect(added.length).toBeGreaterThanOrEqual(2);
    unmount();
    for (const [type, listener] of added) {
      expect(
        removeSpy.mock.calls.some(
          ([removedType, removedListener]) =>
            removedType === type && removedListener === listener,
        ),
      ).toBe(true);
    }
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it("inherits the anchor group when pasting creates rows in a grouped table", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    const cell = document.querySelector<HTMLElement>(
      'tr[data-row-id="r2"] td[data-column-id="name"]',
    )!;
    fireEvent.mouseDown(cell, { button: 0 });
    fireEvent.mouseUp(window);
    const sink = document.querySelector("textarea[aria-hidden]")!;
    fireEvent.paste(sink, {
      clipboardData: { getData: () => "First\nSecond" },
    });

    const all = rows();
    expect(all).toHaveLength(4);
    const created = all.find(
      (row) => !["r1", "r2", "r3"].includes(row.id),
    )!;
    expect(created.values).toMatchObject({ name: "Second", status: "done" });
    expect(tableView().cardOrder.done).toEqual(["r2", created.id]);
    expect(groupRowIds("done")).toEqual(["r2", created.id]);
    expect(
      document.querySelector(`tr[data-row-id="${created.id}"]`),
    ).toBeTruthy();
  });

  it("shows rows created by grouped paste past the initial page limit", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      const tr = editor!.state.tr;
      for (let index = 0; index < 50; index++) {
        insertDatabaseRow(tr, 0, {
          values: { name: `Bulk ${index}`, status: "done" },
        });
      }
      editor!.view.dispatch(tr);
    });
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    expect(groupRowIds("done")).toHaveLength(50);
    const doneRows = document.querySelectorAll<HTMLElement>(
      'tr[data-row-id][data-row-group="done"]',
    );
    const lastCell = doneRows[doneRows.length - 1].querySelector<HTMLElement>(
      'td[data-column-id="name"]',
    )!;
    fireEvent.mouseDown(lastCell, { button: 0 });
    fireEvent.mouseUp(window);
    const beforeIds = new Set(rows().map((row) => row.id));
    const sink = document.querySelector("textarea[aria-hidden]")!;
    fireEvent.paste(sink, {
      clipboardData: { getData: () => "One\nTwo" },
    });
    const created = rows().find((row) => !beforeIds.has(row.id))!;
    expect(created.values.status).toBe("done");
    expect(groupRowIds("done")).toContain(created.id);
    expect(
      document.querySelector(`tr[data-row-id="${created.id}"]`),
    ).toBeTruthy();
  });

  it("clears a stale range end when its group collapses", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      editor!.view.dispatch(
        updateDatabaseView(editor!.state.tr, 0, "t", { groupBy: "status" }),
      );
    });
    const first = document.querySelector<HTMLElement>(
      'tr[data-row-id="r1"] td[data-column-id="name"]',
    )!;
    const last = document.querySelector<HTMLElement>(
      'tr[data-row-id="r2"] td[data-column-id="name"]',
    )!;
    fireEvent.mouseDown(first, { button: 0 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(last, { button: 0, shiftKey: true });
    expect(screen.getByLabelText("Delete rows")).toBeTruthy();
    expect(document.querySelector("[data-in-range]")).toBeTruthy();

    const doneHeader = () =>
      document.querySelector<HTMLElement>('tr[data-group-key="done"]')!;
    fireEvent.click(within(doneHeader()).getByLabelText("Collapse"));
    expect(screen.queryByLabelText("Delete rows")).toBeNull();
    expect(document.querySelector("[data-in-range]")).toBeNull();

    fireEvent.click(within(doneHeader()).getByLabelText("Expand"));
    expect(screen.queryByLabelText("Delete rows")).toBeNull();
    expect(document.querySelector("[data-in-range]")).toBeNull();
  });

  it("keeps select-all ranges that extend past the initial page limit", async () => {
    renderEditor();
    await screen.findByText("Write spec");
    act(() => {
      const tr = editor!.state.tr;
      for (let index = 0; index < 50; index++) {
        insertDatabaseRow(tr, 0, { values: { name: `Bulk ${index}` } });
      }
      editor!.view.dispatch(tr);
    });
    expect(document.querySelectorAll("tr[data-row-id]")).toHaveLength(50);
    const grid = document.querySelector<HTMLElement>("[data-db-focus]")!;
    fireEvent.keyDown(grid, { key: "a", ctrlKey: true });
    expect(screen.getByLabelText("Delete rows")).toBeTruthy();
    expect(document.querySelector("[data-in-range]")).toBeTruthy();
  });
});
