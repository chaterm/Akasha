import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  waitForElementToBeRemoved,
} from "@testing-library/react";
import { TiptapImage } from "@docmost/editor-ext";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { getDefaultStore } from "jotai";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { lightboxRequestAtom } from "@/features/editor/atoms/editor-atoms";
import LightboxView, { getLightboxClickRequest } from "./lightbox-view";

const store = getDefaultStore();

afterEach(() => {
  cleanup();
  store.set(lightboxRequestAtom, null);
});

it("opens one preview for a read-only image and selects the clicked occurrence", async () => {
  const { container } = render(
    <MemoryRouter>
      <LightboxView />
    </MemoryRouter>,
  );
  const editor = new Editor({
    element: container,
    editable: false,
    extensions: [
      StarterKit,
      TiptapImage.configure({
        resize: { enabled: true },
        onPreview: (sourceEditor, src, alt, pos) => {
          store.set(lightboxRequestAtom, {
            editor: sourceEditor,
            type: "image",
            src,
            alt,
            pos,
          });
        },
      }),
    ],
    content: {
      type: "doc",
      content: [
        { type: "image", attrs: { src: "/files/same.png", alt: "First image" } },
        { type: "image", attrs: { src: "/files/same.png", alt: "Second image" } },
      ],
    },
  });

  try {
    const secondImage = editor.state.doc.child(1);
    expect(getLightboxClickRequest(editor, secondImage, 1)).toBeNull();

    fireEvent.click(screen.getByAltText("Second image"));
    const dialog = await screen.findByRole("dialog", { name: "Lightbox" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await waitFor(() => {
      expect(dialog.querySelector(".yarl__slide_current img")?.getAttribute("alt"))
        .toBe("Second image");
      expect(dialog.querySelectorAll(".yarl__slide img").length).toBeGreaterThan(1);
    });

    const closeButton = screen.getByRole("button", { name: "Close" });
    fireEvent.keyDown(closeButton, { key: "Escape" });
    await waitForElementToBeRemoved(dialog);
    expect(store.get(lightboxRequestAtom)).toBeNull();

    fireEvent.click(screen.getByAltText("First image"));
    await screen.findByRole("dialog", { name: "Lightbox" });
    act(() => editor.destroy());
    expect(screen.queryByRole("dialog", { name: "Lightbox" })).toBeNull();
    expect(store.get(lightboxRequestAtom)).toBeNull();
  } finally {
    if (!editor.isDestroyed) editor.destroy();
  }
});
