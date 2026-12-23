import {
  Badge,
  Center,
  Group,
  Loader,
  Table,
  Text,
  Menu,
  ActionIcon,
  ScrollArea,
} from "@mantine/core";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { IconDots } from "@tabler/icons-react";
import { modals } from "@mantine/modals";
import { CustomAvatar } from "@/components/ui/custom-avatar.tsx";
import {
  useChangeSpaceMemberRoleMutation,
  useRemoveSpaceMemberMutation,
  useSpaceMembersInfiniteQuery,
} from "@/features/space/queries/space-query.ts";
import { IconGroupCircle } from "@/components/icons/icon-people-circle.tsx";
import { IRemoveSpaceMember } from "@/features/space/types/space.types.ts";
import RoleSelectMenu from "@/components/ui/role-select-menu.tsx";
import {
  getSpaceRoleLabel,
  getSpaceRoles,
} from "@/features/space/types/space-role-data.ts";
import { formatMemberCount } from "@/lib";
import { useTranslation } from "react-i18next";
import { SearchInput } from "@/components/common/search-input.tsx";
import { AutoTooltipText } from "@/components/ui/auto-tooltip-text.tsx";

type MemberType = "user" | "group";

interface SpaceMembersProps {
  spaceId: string;
  personalOwnerId?: string | null;
  readOnly?: boolean;
  action?: React.ReactNode;
}

export default function SpaceMembersList({
  spaceId,
  personalOwnerId,
  readOnly,
  action,
}: SpaceMembersProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const handleSearch = useCallback((query: string) => setSearch(query), []);

  const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useSpaceMembersInfiniteQuery(spaceId, search);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage) {
          fetchNextPage();
        }
      },
      { root: viewportRef.current, threshold: 0.1 },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const removeSpaceMember = useRemoveSpaceMemberMutation();
  const changeSpaceMemberRoleMutation = useChangeSpaceMemberRoleMutation();

  const handleRoleChange = async (
    memberId: string,
    type: MemberType,
    newRole: string,
    currentRole: string,
  ) => {
    if (newRole === currentRole) {
      return;
    }

    const memberRoleUpdate: {
      spaceId: string;
      role: string;
      userId?: string;
      groupId?: string;
    } = {
      spaceId: spaceId,
      role: newRole,
    };

    if (type === "user") {
      memberRoleUpdate.userId = memberId;
    }
    if (type === "group") {
      memberRoleUpdate.groupId = memberId;
    }

    await changeSpaceMemberRoleMutation.mutateAsync(memberRoleUpdate);
  };

  const onRemove = async (memberId: string, type: MemberType) => {
    const memberToRemove: IRemoveSpaceMember = {
      spaceId: spaceId,
    };

    if (type === "user") {
      memberToRemove.userId = memberId;
    }
    if (type === "group") {
      memberToRemove.groupId = memberId;
    }

    await removeSpaceMember.mutateAsync(memberToRemove);
  };

  const openRemoveModal = (memberId: string, type: MemberType) =>
    modals.openConfirmModal({
      title: t("Remove space member"),
      children: (
        <Text size="sm">
          {t(
            "Are you sure you want to remove this user from the space? The user will lose all access to this space.",
          )}
        </Text>
      ),
      centered: true,
      labels: { confirm: t("Remove"), cancel: t("Cancel") },
      confirmProps: { color: "red" },
      onConfirm: () => onRemove(memberId, type),
    });

  const members = data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <Group
        justify="space-between"
        align="center"
        gap="sm"
        mt="md"
        mb="sm"
        wrap="wrap"
        style={{ flexShrink: 0 }}
      >
        <SearchInput onSearch={handleSearch} withMargin={false} />
        {!readOnly && action}
      </Group>
      <ScrollArea flex={1} mih={80} viewportRef={viewportRef}>
        <Table.ScrollContainer minWidth={500}>
          <Table highlightOnHover verticalSpacing={8}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("Member")}</Table.Th>
                <Table.Th>{t("Role")}</Table.Th>
                {!readOnly && <Table.Th aria-label={t("Action")} />}
              </Table.Tr>
            </Table.Thead>

            <Table.Tbody>
              {members.map((member) => {
                const protectedOwner =
                  member.type === "user" && member.id === personalOwnerId;

                return (
                  <Table.Tr key={`${member.type}-${member.id}`}>
                    <Table.Td>
                      <Group gap="sm" wrap="nowrap">
                        {member.type === "user" && (
                          <CustomAvatar
                            avatarUrl={member?.avatarUrl}
                            name={member.name}
                          />
                        )}

                        {member.type === "group" && <IconGroupCircle />}

                        <div
                          style={{
                            minWidth: 0,
                            overflow: "hidden",
                            maxWidth: 260,
                          }}
                        >
                          <Group gap={6} wrap="nowrap">
                            <AutoTooltipText fz="sm" fw={500} miw={0}>
                              {member.name}
                            </AutoTooltipText>
                            {member.type === "user" && member.isAgent && (
                              <Badge size="xs" color="gray" variant="light">
                                {t("Agent")}
                              </Badge>
                            )}
                          </Group>
                          {(member.type === "group" || member.email) && (
                            <Text fz="xs" c="dimmed">
                              {member.type === "group"
                                ? `${t("Group")} - ${formatMemberCount(member.memberCount, t)}`
                                : member.email}
                            </Text>
                          )}
                        </div>
                      </Group>
                    </Table.Td>

                    <Table.Td>
                      {readOnly || protectedOwner ? (
                        <Text fz="sm">{t(getSpaceRoleLabel(member.role))}</Text>
                      ) : (
                        <RoleSelectMenu
                          roles={getSpaceRoles(!personalOwnerId)}
                          roleName={getSpaceRoleLabel(member.role)}
                          onChange={(newRole) =>
                            handleRoleChange(
                              member.id,
                              member.type,
                              newRole,
                              member.role,
                            )
                          }
                        />
                      )}
                    </Table.Td>

                    {!readOnly && (
                      <Table.Td>
                        {!protectedOwner && (
                          <Menu
                            shadow="xl"
                            position="bottom-end"
                            offset={20}
                            width={200}
                            withArrow
                            arrowPosition="center"
                          >
                            <Menu.Target>
                              <ActionIcon
                                variant="subtle"
                                c="gray"
                                aria-label={t("Member actions")}
                              >
                                <IconDots size={20} stroke={2} />
                              </ActionIcon>
                            </Menu.Target>

                            <Menu.Dropdown>
                              <Menu.Item
                                onClick={() =>
                                  openRemoveModal(member.id, member.type)
                                }
                              >
                                {t("Remove space member")}
                              </Menu.Item>
                            </Menu.Dropdown>
                          </Menu>
                        )}
                      </Table.Td>
                    )}
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>

        <div ref={sentinelRef} style={{ height: 1 }} />

        {isFetchingNextPage && (
          <Center py="xs">
            <Loader size="xs" />
          </Center>
        )}
      </ScrollArea>
    </>
  );
}
