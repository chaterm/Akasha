import {
  ActionIcon,
  Button,
  Dialog,
  Flex,
  Input,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import {
  IconArrowNarrowDown,
  IconArrowNarrowUp,
  IconLetterCase,
  IconReplace,
  IconSearch,
  IconX,
} from "@tabler/icons-react";
import type { Editor } from "@tiptap/react";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAtomValue, useSetAtom } from "jotai";
import {
  sidebarFindHighlightAtom,
  sidebarFindSourceAtom,
} from "@/features/page/tree/atoms/sidebar-find-atoms";
import { useTranslation } from "react-i18next";
import { getHotkeyHandler, useToggle } from "@mantine/hooks";
import { useLocation, useParams } from "react-router-dom";
import { isEditorReady } from "@docmost/editor-ext";
import classes from "./search-replace.module.css";

interface PageFindDialogDialogProps {
  editor: Editor;
  editable?: boolean;
}

function SearchAndReplaceDialog({
  editor,
  editable = true,
}: PageFindDialogDialogProps) {
  const { t } = useTranslation();
  const [searchText, setSearchText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const { spaceSlug } = useParams();
  const source = useAtomValue(sidebarFindSourceAtom);
  const sidebarSource = source?.spaceSlug === spaceSlug ? source : null;
  const setSidebarHighlight = useSetAtom(sidebarFindHighlightAtom);
  const [selectedSidebarId, setSelectedSidebarId] = useState<string | null>(
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const [resultState, setResultState] = useState({
    index: 0,
    total: 0,
    query: "",
    caseSensitive: false,
  });

  const [replaceButton, replaceButtonToggle] = useToggle([
    { isReplaceShow: false, color: "gray" },
    { isReplaceShow: true, color: "blue" },
  ]);

  const [caseSensitive, caseSensitiveToggle] = useToggle([
    { isCaseSensitive: false, color: "gray" },
    { isCaseSensitive: true, color: "blue" },
  ]);

  const searchInputEvent = (event: React.ChangeEvent<HTMLInputElement>) => {
    setSearchText(event.target.value);
  };

  const replaceInputEvent = (event: React.ChangeEvent<HTMLInputElement>) => {
    setReplaceText(event.target.value);
  };

  const closeDialog = useCallback(() => {
    setSearchText("");
    setReplaceText("");
    setSelectedSidebarId(null);
    setIsOpen(false);
    if (replaceButton.isReplaceShow) {
      replaceButtonToggle();
    }
    if (isEditorReady(editor)) {
      editor.commands.setSearchTerms([""]);
    }
  }, [editor, replaceButton.isReplaceShow, replaceButtonToggle]);

  const scrollToBodyMatch = () => {
    editor.view.dom
      .querySelector(".search-result-current")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const sidebarMatches = useMemo(() => {
    if (!isOpen || !sidebarSource || !searchText.trim()) return [];
    const literal = searchText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(
      literal,
      caseSensitive.isCaseSensitive ? "u" : "iu",
    );
    return sidebarSource.pages
      .filter(({ label }) => pattern.test(label))
      .map(({ id }) => id);
  }, [isOpen, sidebarSource, searchText, caseSensitive.isCaseSensitive]);

  const selectedSidebarIndex = selectedSidebarId
    ? sidebarMatches.indexOf(selectedSidebarId)
    : -1;
  // Don't jump to the sidebar before the editor has evaluated the new query.
  const bodyResultsReady =
    resultState.query === searchText &&
    resultState.caseSensitive === caseSensitive.isCaseSensitive;
  const sidebarIndex =
    selectedSidebarIndex >= 0
      ? selectedSidebarIndex
      : bodyResultsReady && resultState.total === 0 && sidebarMatches.length > 0
        ? 0
        : -1;
  const activeSidebarId = sidebarMatches[sidebarIndex] ?? null;
  const total = resultState.total + sidebarMatches.length;
  const index =
    activeSidebarId !== null
      ? resultState.total + sidebarIndex
      : Math.max(0, Math.min(resultState.index, resultState.total - 1));

  useEffect(() => {
    if (selectedSidebarId !== null && selectedSidebarIndex < 0) {
      setSelectedSidebarId(null);
    }
  }, [selectedSidebarId, selectedSidebarIndex]);

  useEffect(() => {
    if (sidebarMatches.length === 0) return;
    setSidebarHighlight({
      matchIds: new Set(sidebarMatches),
      activeId: activeSidebarId,
    });
    return () => setSidebarHighlight(null);
  }, [sidebarMatches, activeSidebarId, setSidebarHighlight]);

  useEffect(() => {
    if (activeSidebarId !== null) sidebarSource?.scrollTo(activeSidebarId);
  }, [activeSidebarId, sidebarSource]);

  const move = (delta: number) => {
    if (total === 0 || !isEditorReady(editor)) return;
    const target = (index + delta + total) % total;
    if (target >= resultState.total) {
      const id = sidebarMatches[target - resultState.total];
      if (id === activeSidebarId) sidebarSource?.scrollTo(id);
      setSelectedSidebarId(id);
    } else {
      setSelectedSidebarId(null);
      editor.commands.setSearchResultIndex(target);
      scrollToBodyMatch();
    }
  };
  const next = () => move(1);
  const previous = () => move(-1);

  const replace = () => {
    if (!isEditorReady(editor) || activeSidebarId !== null) return;
    if (!editor.commands.setSearchResultIndex(index)) return;
    editor.commands.setReplaceTerm(replaceText);
    editor.commands.replace();
    scrollToBodyMatch();
  };

  const replaceAll = () => {
    if (!isEditorReady(editor)) return;
    editor.commands.setReplaceTerm(replaceText);
    editor.commands.replaceAll();
  };

  useEffect(() => {
    const syncResults = () => {
      const storage = editor.storage.searchAndReplace;
      const index = storage.resultIndex;
      const total = storage.results.length;
      const query = storage.searchTerms[0] ?? "";
      const caseSensitive = storage.caseSensitive;
      setResultState((current) =>
        current.index === index &&
        current.total === total &&
        current.query === query &&
        current.caseSensitive === caseSensitive
          ? current
          : { index, total, query, caseSensitive },
      );
    };

    syncResults();
    editor.on("transaction", syncResults);
    return () => {
      editor.off("transaction", syncResults);
    };
  }, [editor]);

  useEffect(() => {
    if (!isOpen || !isEditorReady(editor)) return;
    setSelectedSidebarId(null);
    editor
      .chain()
      .setSearchTerms([searchText])
      .setCaseSensitive(caseSensitive.isCaseSensitive)
      .resetIndex()
      .run();
    editor.commands.selectCurrentItem();
  }, [editor, isOpen, searchText, caseSensitive.isCaseSensitive]);

  const handleOpenEvent = useCallback(() => {
    if (!isEditorReady(editor)) return;
    setIsOpen(true);
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to);
    if (selectedText) setSearchText(selectedText);
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editor]);

  useEffect(() => {
    document.addEventListener("openFindDialogFromEditor", handleOpenEvent);
    document.addEventListener("closeFindDialogFromEditor", closeDialog);
    return () => {
      document.removeEventListener("openFindDialogFromEditor", handleOpenEvent);
      document.removeEventListener("closeFindDialogFromEditor", closeDialog);
    };
  }, [handleOpenEvent, closeDialog]);

  const { pathname } = useLocation();
  const previousPathname = useRef(pathname);
  useEffect(() => {
    if (previousPathname.current !== pathname && isOpen) {
      closeDialog();
    }
    previousPathname.current = pathname;
  }, [pathname, isOpen, closeDialog]);

  const resultsCount = !searchText.trim()
    ? ""
    : total > 0
      ? `${index + 1}/${total}`
      : t("Not found");

  return (
    <Dialog
      className={classes.findDialog}
      opened={isOpen}
      size="lg"
      radius="md"
      w={"auto"}
      position={{ top: 90, right: 50 }}
      withBorder
      transitionProps={{ transition: "slide-down" }}
      aria-label={t("Find and replace")}
    >
      <Stack gap="xs">
        <Flex align="center" gap="xs">
          <Input
            ref={inputRef}
            placeholder={t("Find")}
            aria-label={t("Find")}
            leftSection={<IconSearch size={16} />}
            rightSection={
              <Text size="xs" ta="right">
                {resultsCount}
              </Text>
            }
            rightSectionWidth="70"
            rightSectionPointerEvents="all"
            size="xs"
            w={220}
            onChange={searchInputEvent}
            value={searchText}
            autoFocus
            onKeyDown={getHotkeyHandler([
              ["Enter", next],
              ["shift+Enter", previous],
              ["Escape", closeDialog],
              ["alt+C", () => caseSensitiveToggle()],
              ...(editable
                ? [
                    ["alt+R", () => replaceButtonToggle()] satisfies [
                      string,
                      () => void,
                    ],
                  ]
                : []),
            ])}
          />

          <ActionIcon.Group>
            <Tooltip label={t("Previous match (Shift+Enter)")}>
              <ActionIcon
                variant="subtle"
                color="gray"
                onClick={previous}
                aria-label={t("Previous match (Shift+Enter)")}
              >
                <IconArrowNarrowUp
                  style={{ width: "70%", height: "70%" }}
                  stroke={1.5}
                />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t("Next match (Enter)")}>
              <ActionIcon
                variant="subtle"
                color="gray"
                onClick={next}
                aria-label={t("Next match (Enter)")}
              >
                <IconArrowNarrowDown
                  style={{ width: "70%", height: "70%" }}
                  stroke={1.5}
                />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t("Match case (Alt+C)")}>
              <ActionIcon
                variant="subtle"
                color={caseSensitive.color}
                onClick={() => caseSensitiveToggle()}
                aria-label={t("Match case (Alt+C)")}
                aria-pressed={caseSensitive.isCaseSensitive}
              >
                <IconLetterCase
                  style={{ width: "70%", height: "70%" }}
                  stroke={1.5}
                />
              </ActionIcon>
            </Tooltip>
            {editable && (
              <Tooltip label={t("Replace")}>
                <ActionIcon
                  variant="subtle"
                  color={replaceButton.color}
                  onClick={() => replaceButtonToggle()}
                  aria-label={t("Replace")}
                  aria-pressed={replaceButton.isReplaceShow}
                >
                  <IconReplace
                    style={{ width: "70%", height: "70%" }}
                    stroke={1.5}
                  />
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip label={t("Close (Escape)")}>
              <ActionIcon
                variant="subtle"
                color="gray"
                onClick={closeDialog}
                aria-label={t("Close (Escape)")}
              >
                <IconX style={{ width: "70%", height: "70%" }} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          </ActionIcon.Group>
        </Flex>
        {replaceButton.isReplaceShow && editable && (
          <Flex align="center" gap="xs">
            <Input
              placeholder={t("Replace")}
              aria-label={t("Replace")}
              leftSection={<IconReplace size={16} />}
              rightSection={<div></div>}
              rightSectionPointerEvents="all"
              size="xs"
              w={180}
              autoFocus
              onChange={replaceInputEvent}
              value={replaceText}
              onKeyDown={getHotkeyHandler([
                ["Enter", replace],
                ["Escape", closeDialog],
                ["ctrl+alt+Enter", replaceAll],
              ])}
            />
            <ActionIcon.Group>
              <Tooltip label={t("Replace (Enter)")}>
                <Button
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={replace}
                  disabled={activeSidebarId !== null || resultState.total === 0}
                >
                  {t("Replace")}
                </Button>
              </Tooltip>
              <Tooltip label={t("Replace all (Ctrl+Alt+Enter)")}>
                <Button
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={replaceAll}
                  disabled={resultState.total === 0}
                >
                  {t("Replace all")}
                </Button>
              </Tooltip>
            </ActionIcon.Group>
          </Flex>
        )}
      </Stack>
    </Dialog>
  );
}

export default SearchAndReplaceDialog;
