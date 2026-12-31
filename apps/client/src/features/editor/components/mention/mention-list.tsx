import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSearchSuggestionsQuery } from "@/features/search/queries/search-query.ts";
import {
  ActionIcon,
  Divider,
  Group,
  Paper,
  ScrollArea,
  Text,
  UnstyledButton,
  VisuallyHidden,
} from "@mantine/core";
import clsx from "clsx";
import classes from "./mention.module.css";
import { CustomAvatar } from "@/components/ui/custom-avatar.tsx";
import { IconFileDescription, IconPlus } from "@tabler/icons-react";
import { useSpaceQuery } from "@/features/space/queries/space-query.ts";
import { useParams } from "react-router-dom";
import { v7 as uuid7 } from "uuid";
import { useAtom } from "jotai";
import { currentUserAtom } from "@/features/user/atoms/current-user-atom.ts";
import {
  MentionListProps,
  MentionSuggestionItem,
} from "@/features/editor/components/mention/mention.type.ts";
import { IPage } from "@/features/page/types/page.types";
import {
  useCreatePageMutation,
  usePageQuery,
} from "@/features/page/queries/page-query";
import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom";
import { treeModel } from "@/features/page/tree/model/tree-model";
import { SpaceTreeNode } from "@/features/page/tree/types";
import { useTranslation } from "react-i18next";
import { useQueryEmit } from "@/features/websocket/use-query-emit";
import { extractPageSlugId } from "@/lib";
import { AutoTooltipText } from "@/components/ui/auto-tooltip-text.tsx";
import { recentMentionIds, rememberMention } from "./recent-mentions";

const MentionList = forwardRef<any, MentionListProps>((props, ref) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const { pageSlug, spaceSlug } = useParams();
  const { data: page } = usePageQuery({ pageId: extractPageSlugId(pageSlug) });
  const { data: space } = useSpaceQuery(spaceSlug);
  const [currentUser] = useAtom(currentUserAtom);
  const viewerId = currentUser?.user.id;
  const recentIds = useMemo(
    () => (!props.pageOnly && viewerId ? recentMentionIds(viewerId) : []),
    [props.pageOnly, viewerId],
  );
  const { t } = useTranslation();
  const [data, setData] = useAtom(treeDataAtom);
  const createPageMutation = useCreatePageMutation();
  const emit = useQueryEmit();
  const isInCommentContext = props.isInCommentContext ?? false;

  const { data: suggestion, isLoading } = useSearchSuggestionsQuery({
    query: props.query,
    includeUsers: !props.pageOnly,
    ...(!props.pageOnly && {
      viewerId,
      excludeDeactivatedUsers: true,
      ...(!props.query.trim() && { recentMentionUserIds: recentIds }),
    }),
    includePages: true,
    spaceId: space?.id,
    limit: props.query ? 10 : 5,
    preload: true,
  });

  const createPageItem = (label: string): MentionSuggestionItem => {
    return {
      id: null,
      label: label,
      entityType: "page",
      entityId: null,
      slugId: null,
      icon: null,
    };
  };

  const renderItems = useMemo(() => {
    if (!suggestion || isLoading) return [];
    let items: MentionSuggestionItem[] = [];

    if (!props.pageOnly && suggestion.users?.length) {
      items.push({
        entityType: "header",
        label: suggestion.hasRecentMentions
          ? t("Recently mentioned")
          : t("People"),
      });

      items = items.concat(
        suggestion.users.map((user) => ({
          id: uuid7(),
          label: user.name,
          entityType: "user",
          entityId: user.id,
          avatarUrl: user.avatarUrl,
        })),
      );
    }

    if (suggestion?.pages?.length > 0) {
      items.push({ entityType: "header", label: t("Pages") });
      items = items.concat(
        suggestion.pages.map((page) => ({
          id: uuid7(),
          label: page.title || t("Untitled"),
          entityType: "page",
          entityId: page.id,
          slugId: page.slugId,
          icon: page.icon,
          spaceName: page.space?.name,
          spaceSlug: page.space?.slug,
        })),
      );
    }
    if (!isInCommentContext && props.query) {
      items.push(createPageItem(props.query));
    }

    return items;
  }, [
    suggestion,
    isLoading,
    props.pageOnly,
    props.query,
    isInCommentContext,
    t,
  ]);

  async function createPage(title: string) {
    const payload: { spaceId: string; parentPageId?: string; title: string } = {
      spaceId: space.id,
      parentPageId: page.id || null,
      title: title,
    };

    let createdPage: IPage;
    try {
      createdPage = await createPageMutation.mutateAsync(payload);
      const parentId = page.id || null;
      const newNode: SpaceTreeNode = {
        id: createdPage.id,
        slugId: createdPage.slugId,
        name: createdPage.title,
        position: createdPage.position,
        spaceId: createdPage.spaceId,
        parentPageId: createdPage.parentPageId,
        hasChildren: false,
        children: [],
      };

      const lastIndex = data.length;

      setData(treeModel.insert(data, parentId, newNode, lastIndex));

      props.command({
        id: uuid7(),
        label: createdPage.title || "Untitled",
        entityType: "page",
        entityId: createdPage.id,
        slugId: createdPage.slugId,
        creatorId: currentUser?.user.id,
      });

      setTimeout(() => {
        emit({
          operation: "addTreeNode",
          spaceId: space.id,
          payload: {
            parentId,
            index: lastIndex,
            data: newNode,
          },
        });
      }, 50);
    } catch (err) {
      throw new Error("Failed to create page");
    }
  }

  function selectItem(index: number) {
    const item = renderItems?.[index];
    if (item) {
      if (item.entityType === "user") {
        props.command({
          id: item.id,
          label: item.label,
          entityType: "user",
          entityId: item.entityId,
          creatorId: viewerId,
        });
        rememberMention(viewerId, item.entityId);
      }
      if (item.entityType === "page" && item.id !== null) {
        props.command({
          id: item.id,
          label: item.label || t("Untitled"),
          entityType: "page",
          entityId: item.entityId,
          slugId: item.slugId,
          creatorId: currentUser?.user.id,
        });
      }
      if (item.entityType === "page" && item.id === null) {
        createPage(item.label);
      }
    }
  }

  const [selection, setSelection] = useState({ query: props.query, index: 1 });
  if (selection.query !== props.query) {
    setSelection({ query: props.query, index: 1 });
  }
  const selectedIndex =
    renderItems[selection.index]?.entityType !== "header" &&
    renderItems[selection.index]
      ? selection.index
      : renderItems.findIndex((item) => item.entityType !== "header");

  const moveSelection = (step: number) => {
    if (selectedIndex < 0) return;
    let index = selectedIndex;
    do {
      index = (index + step + renderItems.length) % renderItems.length;
    } while (renderItems[index].entityType === "header");
    setSelection({ query: props.query, index });
  };

  const selectableCount = renderItems.filter(
    (item) => item.entityType !== "header",
  ).length;
  const countAnnouncement = isLoading
    ? t("Loading…")
    : selectableCount
      ? t("{{count}} result available", { count: selectableCount })
      : t("No results");
  const selected = renderItems[selectedIndex];
  let selectionAnnouncement = "";
  if (selected?.entityType === "user") {
    selectionAnnouncement = `${t("People")}: ${selected.label}`;
  } else if (selected?.entityType === "page") {
    const group = selected.id === null ? t("Create page") : t("Pages");
    selectionAnnouncement = `${group}: ${selected.label || t("Untitled")}`;
    if (selected.spaceName) selectionAnnouncement += `, ${selected.spaceName}`;
  }

  useImperativeHandle(ref, () => ({
    itemCount: renderItems.length,
    onKeyDown: ({ event }) => {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        moveSelection(event.key === "ArrowUp" ? -1 : 1);
        return true;
      }

      if (event.key === "Enter" && selectedIndex >= 0) {
        selectItem(selectedIndex);
        return true;
      }

      return false;
    },
  }));

  useEffect(() => {
    viewportRef.current
      ?.querySelector(`[data-item-index="${selectedIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const popupWidth = isInCommentContext ? 280 : 320;

  if (renderItems.length === 0) {
    return (
      <Paper id="mention" shadow="md" py="xs" withBorder radius="md">
        <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
          {countAnnouncement}
        </VisuallyHidden>
        <Text c="dimmed" size="sm" px="sm">
          {isLoading ? t("Loading…") : t("No results")}
        </Text>
      </Paper>
    );
  }

  const hasUsers = renderItems.some((item) => item.entityType === "user");
  const hasPages = renderItems.some(
    (item) => item.entityType === "page" && item.id !== null,
  );
  const createPageItemData = renderItems.find(
    (item) => item.entityType === "page" && item.id === null,
  );

  return (
    <Paper
      id="mention"
      shadow="md"
      withBorder
      radius="md"
      py={6}
      role="listbox"
      aria-label={t("Mention suggestions")}
      aria-activedescendant={`mention-option-${selectedIndex}`}
    >
      <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
        {countAnnouncement}
      </VisuallyHidden>
      <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
        {selectionAnnouncement}
      </VisuallyHidden>
      <ScrollArea.Autosize
        viewportRef={viewportRef}
        mah={350}
        w={popupWidth}
        scrollbars={"y"}
        scrollbarSize={6}
        overscrollBehavior={"contain"}
        styles={{ content: { minWidth: 0 } }}
      >
        {renderItems?.map((item, index) => {
          if (item.entityType === "header") {
            const isFirst = index === 0;
            return (
              <div key={`${item.label}-${index}`} role="presentation">
                {!isFirst && <Divider my={6} />}
                <Text
                  c="dimmed"
                  size="xs"
                  fw={500}
                  px="sm"
                  pt={isFirst ? 2 : 4}
                  pb={4}
                  tt="uppercase"
                  style={{ userSelect: "none" }}
                >
                  {item.label}
                </Text>
              </div>
            );
          } else if (item.entityType === "user") {
            return (
              <UnstyledButton
                data-item-index={index}
                key={index}
                id={`mention-option-${index}`}
                role="option"
                aria-selected={index === selectedIndex}
                onClick={() => selectItem(index)}
                className={clsx(classes.menuBtn, {
                  [classes.selectedItem]: index === selectedIndex,
                })}
                px="sm"
              >
                <Group gap="sm">
                  <CustomAvatar
                    size={"sm"}
                    avatarUrl={item.avatarUrl}
                    name={item.label}
                  />

                  <div style={{ flex: 1 }}>
                    <AutoTooltipText size="sm" fw={500}>
                      {item.label}
                    </AutoTooltipText>
                  </div>
                </Group>
              </UnstyledButton>
            );
          } else if (item.entityType === "page" && item.id !== null) {
            return (
              <UnstyledButton
                data-item-index={index}
                key={index}
                id={`mention-option-${index}`}
                role="option"
                aria-selected={index === selectedIndex}
                onClick={() => selectItem(index)}
                className={clsx(classes.menuBtn, {
                  [classes.selectedItem]: index === selectedIndex,
                })}
                px="sm"
              >
                <Group gap="sm" wrap="nowrap">
                  <ActionIcon
                    variant="subtle"
                    component="div"
                    aria-hidden="true"
                    color="gray"
                    size="sm"
                  >
                    {item.icon || (
                      <IconFileDescription size={18} stroke={1.5} />
                    )}
                  </ActionIcon>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <AutoTooltipText size="sm" fw={500} truncate>
                      {item.label}
                    </AutoTooltipText>
                    {item.spaceName && (
                      <Text size="xs" c="dimmed" truncate>
                        {item.spaceName}
                      </Text>
                    )}
                  </div>
                </Group>
              </UnstyledButton>
            );
          } else {
            return null;
          }
        })}

        {createPageItemData && !isInCommentContext && (
          <>
            {(hasUsers || hasPages) && <Divider my={6} />}
            <UnstyledButton
              data-item-index={renderItems.indexOf(createPageItemData)}
              id={`mention-option-${renderItems.indexOf(createPageItemData)}`}
              role="option"
              aria-selected={
                renderItems.indexOf(createPageItemData) === selectedIndex
              }
              onClick={() =>
                selectItem(renderItems.indexOf(createPageItemData))
              }
              className={clsx(classes.menuBtn, {
                [classes.selectedItem]:
                  renderItems.indexOf(createPageItemData) === selectedIndex,
              })}
              px="sm"
            >
              <Group gap="sm" wrap="nowrap">
                <ActionIcon
                  variant="subtle"
                  component="div"
                  color="gray"
                  size="sm"
                  aria-hidden="true"
                >
                  <IconPlus size={16} stroke={1.5} />
                </ActionIcon>

                <div style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                  <Text size="sm" fw={500} truncate>
                    {t("Create page")}: {createPageItemData.label}
                  </Text>
                </div>
              </Group>
            </UnstyledButton>
          </>
        )}
      </ScrollArea.Autosize>
    </Paper>
  );
});

export default MentionList;
