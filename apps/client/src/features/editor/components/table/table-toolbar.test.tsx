import { MantineProvider, Menu } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor, Node as TiptapNode, type JSONContent } from "@tiptap/core";
import { EditorProvider } from "@tiptap/react";
import { TextAlign } from "@tiptap/extension-text-align";
import { CellSelection } from "@tiptap/pm/tables";
import {
  CustomTable,
  TableCell,
  TableHandleCommandsExtension,
  TableHeader,
  TableReadonlySort,
  TableRow,
} from "@docmost/editor-ext";
import StarterKit from "@tiptap/starter-kit";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { TableSelectionToolbar } from "./table-selection-toolbar";
import TableMenu from "./table-menu";
import TableCellMenu from "./table-cell-menu";
import { TableActionsMenuItems } from "./table-actions-menu";
import { RowHandleMenu } from "./handle/menus/row-handle-menu";
import { ColumnHandleMenu } from "./handle/menus/column-handle-menu";
import { clearTableSelection } from "./lib/clear-table-selection";
import { createTableToolbarVirtualElement } from "./lib/table-toolbar-position";
import { floatingToolbarTop } from "@/features/editor/components/common/floating-toolbar-position";

vi.mock("@mantine/notifications", () => ({ notifications: { show: vi.fn() } }));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en-US" } }),
  };
});

const cell = (text: string): JSONContent => ({
  type: "tableCell",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

const tableDoc = (): JSONContent => ({
  type: "doc",
  content: [
    {
      type: "table",
      content: [
        { type: "tableRow", content: [cell("A1"), cell("B1")] },
        { type: "tableRow", content: [cell("A2"), cell("B2")] },
      ],
    },
  ],
});

function createEditor(content: JSONContent = tableDoc()) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    extensions: [
      StarterKit.configure({ trailingNode: false }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      CustomTable.configure({ resizable: false }),
      TableRow,
      TableHeader.extend({ content: "block+" }),
      TableCell.extend({ content: "block+" }),
      TableHandleCommandsExtension,
      TableReadonlySort,
    ],
    content,
  });
}

function selectText(editor: Editor, text: string) {
  let pos = -1;
  editor.state.doc.descendants((node, p) => {
    if (node.isText && node.text === text) pos = p;
  });
  editor.commands.setTextSelection(pos);
}

function cellPositions(editor: Editor) {
  const positions: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell" || node.type.name === "tableHeader")
      positions.push(pos);
  });
  return positions;
}

function selectCells(editor: Editor, from: number, to: number) {
  const positions = cellPositions(editor);
  const selection = CellSelection.create(
    editor.state.doc,
    positions[from],
    positions[to],
  );
  editor.view.dispatch(editor.state.tr.setSelection(selection));
}

function renderUi(ui: React.ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

function buttonLabels() {
  return screen
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"));
}

function renderActionsMenu(editor: Editor) {
  return renderUi(
    <Menu opened onChange={() => {}}>
      <Menu.Target>
        <button type="button">anchor</button>
      </Menu.Target>
      <Menu.Dropdown>
        <TableActionsMenuItems editor={editor} />
      </Menu.Dropdown>
    </Menu>,
  );
}

function renderMenuWith(ui: React.ReactElement) {
  return renderUi(
    <Menu opened onChange={() => {}}>
      <Menu.Target>
        <button type="button">anchor</button>
      </Menu.Target>
      <Menu.Dropdown>{ui}</Menu.Dropdown>
    </Menu>,
  );
}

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
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as any;
  Range.prototype.getBoundingClientRect = () =>
    ({
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  vi.stubGlobal("CSS", { escape: (value: string) => value });
});

describe("table selection toolbar", () => {
  it("renders the single-selection toolbar in the unified order", () => {
    const editor = createEditor();
    selectText(editor, "A1");
    renderUi(<TableSelectionToolbar editor={editor} mode="single" />);

    expect(buttonLabels()).toEqual([
      "Background color",
      "Text align",
      "Toggle header cell",
      "Clear cell",
      "Merge cells",
      "Split cell",
      "Add column left",
      "Add column right",
      "Delete current column",
      "Add row above",
      "Add row below",
      "Delete current row",
      "More table actions",
    ]);
    expect(
      (screen.getByLabelText("Merge cells") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByLabelText("Split cell") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByLabelText("Delete current column") as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("renders the multi-selection toolbar with merge enabled and only delete row and column", () => {
    const editor = createEditor();
    selectCells(editor, 0, 3);
    renderUi(<TableSelectionToolbar editor={editor} mode="multi" />);

    expect(buttonLabels()).toEqual([
      "Background color",
      "Text align",
      "Toggle header cell",
      "Clear cells",
      "Merge cells",
      "Split cell",
      "Delete columns",
      "Delete rows",
      "More table actions",
    ]);
    expect(
      (screen.getByLabelText("Merge cells") as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(
      (screen.getByLabelText("Split cell") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("clears cells, toggles header cells and inserts rows and columns from the toolbar", () => {
    const editor = createEditor();
    selectText(editor, "A1");
    renderUi(<TableSelectionToolbar editor={editor} mode="single" />);

    fireEvent.click(screen.getByLabelText("Clear cell"));
    expect(editor.getText()).not.toContain("A1");

    selectText(editor, "B1");
    fireEvent.click(screen.getByLabelText("Toggle header cell"));
    expect(
      editor.state.doc.firstChild!.firstChild!.child(1).type.name,
    ).toBe("tableHeader");

    fireEvent.click(screen.getByLabelText("Add row above"));
    expect(editor.state.doc.firstChild!.childCount).toBe(3);

    fireEvent.click(screen.getByLabelText("Add column right"));
    expect(editor.state.doc.firstChild!.firstChild!.childCount).toBe(3);
  });

  it("keeps delete row and column availability for plain single cells", () => {
    const singleColumn = createEditor({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            { type: "tableRow", content: [cell("A1")] },
            { type: "tableRow", content: [cell("B1")] },
          ],
        },
      ],
    });
    selectText(singleColumn, "A1");
    renderUi(<TableSelectionToolbar editor={singleColumn} mode="single" />);
    expect(
      (screen.getByLabelText("Delete current column") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByLabelText("Delete current row") as HTMLButtonElement).disabled,
    ).toBe(false);
    cleanup();

    const singleRow = createEditor({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            { type: "tableRow", content: [cell("A1"), cell("B1")] },
          ],
        },
      ],
    });
    selectText(singleRow, "A1");
    renderUi(<TableSelectionToolbar editor={singleRow} mode="single" />);
    expect(
      (screen.getByLabelText("Delete current column") as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(
      (screen.getByLabelText("Delete current row") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("enables split for a single merged cell", () => {
    const editor = createEditor({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  attrs: { colspan: 2 },
                  content: [
                    { type: "paragraph", content: [{ type: "text", text: "M" }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    selectText(editor, "M");
    renderUi(<TableSelectionToolbar editor={editor} mode="single" />);
    expect(
      (screen.getByLabelText("Split cell") as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("hides the button tooltip after clicking the button", async () => {
    const editor = createEditor();
    selectText(editor, "A1");
    renderUi(<TableSelectionToolbar editor={editor} mode="single" />);
    const button = screen.getByLabelText("Add row above");
    fireEvent.mouseEnter(button);
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).toBeNull();
    });
  });

  it("opens the more table actions menu from the toolbar", async () => {
    const editor = createEditor();
    selectText(editor, "A1");
    renderUi(<TableSelectionToolbar editor={editor} mode="single" />);
    fireEvent.click(screen.getByLabelText("More table actions"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Toggle header row" }));
    expect(editor.state.doc.firstChild!.firstChild!.firstChild!.type.name).toBe(
      "tableHeader",
    );
  });

  it("clears every cell in a multi-cell selection", () => {
    const editor = createEditor();
    selectCells(editor, 0, 3);
    expect(clearTableSelection(editor)).toBe(true);
    expect(editor.getText().trim()).toBe("");
  });
});

describe("readonly table sort", () => {
  const TestNodeView = TiptapNode.create({
    name: "testNodeView",
    group: "block",
    content: "text*",
    addNodeView() {
      return () => {
        const dom = document.createElement("div");
        const contentDOM = document.createElement("span");
        dom.appendChild(contentDOM);
        return { dom, contentDOM };
      };
    },
  });

  const readonlyExtensions = [
    TestNodeView,
    StarterKit.configure({ trailingNode: false }),
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    CustomTable.configure({ resizable: false }),
    TableRow,
    TableHeader.extend({ content: "block+" }),
    TableCell.extend({ content: "block+" }),
    TableHandleCommandsExtension,
    TableReadonlySort,
  ];

  const headerTableDoc: JSONContent = {
    type: "doc",
    content: [
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              {
                type: "tableHeader",
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "A" }] },
                ],
              },
              {
                type: "tableHeader",
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "B" }] },
                ],
              },
            ],
          },
          { type: "tableRow", content: [cell("A1"), cell("B1")] },
        ],
      },
    ],
  };

  it("adds readonly sort chevrons when EditorContent mounts with custom node views", () => {
    const { container } = render(
      <EditorProvider
        editable={false}
        immediatelyRender={true}
        extensions={readonlyExtensions}
        content={headerTableDoc}
      />,
    );
    expect(
      container.querySelectorAll(".tableReadonlySortChevron").length,
    ).toBeGreaterThan(0);
  });

  it("only adds or removes readonly sort chevrons when editability changes", () => {
    const editor = createEditor({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "H" }] }] },
              ],
            },
            { type: "tableRow", content: [cell("A1")] },
          ],
        },
      ],
    });
    act(() => editor.setEditable(false));
    editor.view.dispatch(editor.state.tr.setMeta("table-test", true));
    expect(
      editor.view.dom.querySelectorAll(".tableReadonlySortChevron").length,
    ).toBeGreaterThan(0);

    act(() => editor.setEditable(true));
    editor.view.dispatch(editor.state.tr.setMeta("table-test", true));
    expect(
      editor.view.dom.querySelectorAll(".tableReadonlySortChevron").length,
    ).toBe(0);
  });
});

describe("table toolbar positioning", () => {
  it("always places the toolbar below the table and clamps it inside the view", () => {
    expect(
      floatingToolbarTop({
        tableBottom: 300,
        viewHeight: 800,
        toolbarHeight: 40,
      }),
    ).toBe(315);
    expect(
      floatingToolbarTop({
        tableBottom: 760,
        viewHeight: 800,
        toolbarHeight: 40,
      }),
    ).toBe(752);
    expect(
      floatingToolbarTop({
        tableBottom: 1200,
        viewHeight: 800,
        toolbarHeight: 40,
      }),
    ).toBe(752);
    expect(
      floatingToolbarTop({
        tableBottom: -100,
        viewHeight: 800,
        toolbarHeight: 40,
      }),
    ).toBe(8);
    expect(
      floatingToolbarTop({
        tableBottom: 700,
        viewHeight: 800,
        toolbarHeight: 40,
      }),
    ).toBe(715);
    expect(
      floatingToolbarTop({
        tableBottom: -100,
        viewHeight: 800,
        toolbarHeight: 40,
        stickyTop: 120,
      }),
    ).toBe(120);
  });

  it("centers the toolbar in the main content area and sticks below the editor toolbar", () => {
    const editor = createEditor();
    selectText(editor, "A1");
    const wrapper = editor.view.dom.querySelector<HTMLElement>(
      ".tableWrapper",
    )!;
    expect(wrapper).toBeTruthy();
    const rect = {
      top: 100,
      bottom: 300,
      left: -500,
      right: 2500,
      height: 200,
      width: 3000,
    } as DOMRect;
    wrapper.getBoundingClientRect = () => rect;
    const previousWidth = window.innerWidth;
    const previousHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1000,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 800,
    });
    const main = document.createElement("div");
    main.className = "mantine-AppShell-main";
    let mainRect = {
      left: 120,
      right: 880,
      width: 760,
      top: 0,
      bottom: 800,
      height: 800,
      x: 120,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
    main.getBoundingClientRect = () => mainRect;
    document.body.appendChild(main);
    try {
      const box = createTableToolbarVirtualElement(editor, () => null)
        .getBoundingClientRect();
      expect(box.left).toBe(120);
      expect(box.right).toBe(880);
      expect(box.width).toBe(760);
      expect(box.top).toBe(315);

      mainRect = {
        ...mainRect,
        left: 200,
        right: 700,
        width: 500,
        x: 200,
        toJSON: () => ({}),
      } as DOMRect;
      const resized = createTableToolbarVirtualElement(editor, () => null)
        .getBoundingClientRect();
      expect(resized.left).toBe(200);
      expect(resized.right).toBe(700);
      expect(resized.width).toBe(500);

      const aboveRect = { ...rect, top: -400, bottom: -100 } as DOMRect;
      wrapper.getBoundingClientRect = () => aboveRect;
      expect(
        createTableToolbarVirtualElement(editor, () => null)
          .getBoundingClientRect().top,
      ).toBe(8);

      const fixedToolbar = document.createElement("div");
      fixedToolbar.dataset.fixedToolbar = "true";
      fixedToolbar.getBoundingClientRect = () =>
        ({
          top: 90,
          bottom: 120,
          height: 30,
          left: 0,
          right: 1000,
          width: 1000,
          x: 0,
          y: 90,
          toJSON: () => ({}),
        }) as DOMRect;
      document.body.appendChild(fixedToolbar);
      try {
        expect(
          createTableToolbarVirtualElement(editor, () => null)
            .getBoundingClientRect().top,
        ).toBe(120);
      } finally {
        fixedToolbar.remove();
      }

      const belowRect = { ...rect, top: 900, bottom: 1100 } as DOMRect;
      wrapper.getBoundingClientRect = () => belowRect;
      expect(
        createTableToolbarVirtualElement(editor, () => null)
          .getBoundingClientRect().top,
      ).toBe(800 - 8 - 44);
    } finally {
      main.remove();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: previousWidth,
      });
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: previousHeight,
      });
    }
  });
});

describe("table toolbar exclusivity", () => {
  it("hides the table toolbar while the database grid has focus", async () => {
    const editor = createEditor();
    selectText(editor, "A1");
    editor.commands.focus();
    renderUi(
      <>
        <TableMenu editor={editor} />
        <TableCellMenu editor={editor} />
      </>,
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Toggle header cell")).toBeTruthy(),
    );

    const grid = document.createElement("div");
    grid.tabIndex = 0;
    grid.setAttribute("data-db-focus", "");
    document.body.appendChild(grid);
    try {
      await act(async () => {
        grid.focus();
        fireEvent.focusIn(grid);
      });
      expect(screen.queryByLabelText("Toggle header cell")).toBeNull();

      await act(async () => {
        editor.commands.focus();
        fireEvent.focusIn(editor.view.dom);
      });
      await waitFor(() =>
        expect(screen.getByLabelText("Toggle header cell")).toBeTruthy(),
      );
    } finally {
      grid.remove();
    }
  });
});

describe("table actions menu", () => {
  it("lists whole-table actions and deletes the table immediately", () => {
    const editor = createEditor();
    selectText(editor, "A1");
    renderActionsMenu(editor);

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual([
      "Fit columns to content",
      "Toggle header row",
      "Toggle header column",
      "Copy table",
      "Delete table",
    ]);

    fireEvent.click(screen.getByRole("menuitem", { name: "Delete table" }));
    expect(editor.state.doc.firstChild?.type.name).not.toBe("table");
    expect(screen.queryByRole("menuitem", { name: "Confirm delete table" })).toBeNull();
  });

  it("copies the table and shows a copied notification", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const editor = createEditor();
    selectText(editor, "A1");
    renderActionsMenu(editor);
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy table" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toContain("A1\tB1");
    await waitFor(() =>
      expect(notifications.show).toHaveBeenCalledWith({ message: "Table copied" }),
    );
  });

  it("falls back to plain text when rich clipboard write fails", async () => {
    vi.mocked(notifications.show).mockClear();
    const write = vi.fn().mockRejectedValue(new Error("denied"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write, writeText },
    });
    const previousClipboardItem = (globalThis as any).ClipboardItem;
    (globalThis as any).ClipboardItem = class {
      constructor(public items: Record<string, Blob>) {}
    };
    try {
      const editor = createEditor();
      selectText(editor, "A1");
      renderActionsMenu(editor);
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy table" }));
      await waitFor(() => expect(writeText).toHaveBeenCalled());
      expect(writeText.mock.calls[0][0]).toContain("A1\tB1");
      await waitFor(() =>
        expect(notifications.show).toHaveBeenCalledWith({
          message: "Table copied",
        }),
      );
    } finally {
      if (previousClipboardItem === undefined) {
        delete (globalThis as any).ClipboardItem;
      } else {
        (globalThis as any).ClipboardItem = previousClipboardItem;
      }
    }
  });

  it("keeps delete table and fit columns out of the row and column menus", () => {
    const editor = createEditor();
    const tableNode = editor.state.doc.firstChild!;
    const tablePos = 0;

    renderMenuWith(
      <RowHandleMenu
        editor={editor}
        index={0}
        tableNode={tableNode}
        tablePos={tablePos}
      />,
    );
    expect(screen.queryByRole("menuitem", { name: "Delete table" })).toBeNull();
    cleanup();

    renderMenuWith(
      <ColumnHandleMenu
        editor={editor}
        index={0}
        tableNode={tableNode}
        tablePos={tablePos}
      />,
    );
    expect(screen.queryByRole("menuitem", { name: "Delete table" })).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Fit columns to content" }),
    ).toBeNull();
  });
});
