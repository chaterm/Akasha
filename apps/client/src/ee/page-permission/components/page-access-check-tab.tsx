import { useState } from "react";
import { Alert, Button, Group, List, Select, Stack } from "@mantine/core";
import type { ComboboxItem } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useWorkspaceMembersQuery } from "@/features/workspace/queries/workspace-query";
import { renderMemberOption } from "@/features/space/components/member-select-option";
import { checkPageAccess } from "@/ee/page-permission/services/page-permission-service";

export function PageAccessCheckTab({ pageId }: { pageId: string }) {
  const { t } = useTranslation();
  const [selectedUser, setSelectedUser] = useState<ComboboxItem | null>(null);
  const [searchValue, setSearchValue] = useState("");
  const search = searchValue === selectedUser?.label ? "" : searchValue.trim();
  const [query] = useDebouncedValue(search, 300);
  const members = useWorkspaceMembersQuery({ query, limit: 20 });
  const check = useMutation({ mutationFn: checkPageAccess });
  const result = search ? undefined : check.data;
  const options: ComboboxItem[] =
    query === search && !members.isPlaceholderData
      ? (members.data?.items ?? []).map((user) => ({
          value: user.id,
          label: `${user.name} (${user.email})`,
          name: user.name,
          email: user.email,
          avatarUrl: user.avatarUrl,
        }))
      : [];
  if (
    selectedUser &&
    !search &&
    !options.some(({ value }) => value === selectedUser.value)
  ) {
    options.unshift(selectedUser);
  }

  return (
    <Stack gap="md">
      <Group align="flex-end" gap="xs" wrap="nowrap">
        <Select
          flex={1}
          miw={0}
          variant="filled"
          label={t("Select a user")}
          placeholder={t("Search by name or email")}
          data={options}
          value={selectedUser?.value ?? null}
          onChange={(value, option) => {
            setSelectedUser(value ? option : null);
            setSearchValue(value ? option.label : "");
            check.reset();
          }}
          searchable
          renderOption={renderMemberOption}
          maxDropdownHeight="min(300px, var(--member-list-height, 300px))"
          comboboxProps={{
            withinPortal: true,
            position: "bottom",
            middlewares: {
              flip: false,
              size: {
                padding: 8,
                apply: ({ availableHeight, elements }) => {
                  elements.floating.style.setProperty(
                    "--member-list-height",
                    `${Math.max(0, availableHeight - 10)}px`,
                  );
                },
              },
            },
          }}
          searchValue={searchValue}
          onSearchChange={setSearchValue}
          filter={({ options }) => options}
          nothingFoundMessage={t(
            query !== search || members.isFetching
              ? "Loading…"
              : members.isError
                ? "Could not load users"
                : "No user found",
          )}
          disabled={check.isPending}
          clearable
        />
        <Button
          disabled={!selectedUser || searchValue !== selectedUser.label}
          loading={check.isPending}
          onClick={() =>
            selectedUser && check.mutate({ pageId, userId: selectedUser.value })
          }
        >
          {t("Check access")}
        </Button>
      </Group>

      {check.isError && !search && (
        <Alert color="red">{t("Could not check access")}</Alert>
      )}
      {result?.canAccess === true && (
        <Alert color="green">{t("This user can access the page")}</Alert>
      )}
      {result?.canAccess === false && (
        <Alert color="red" title={t("This user cannot access the page")}>
          {result.reason === "user_disabled" &&
            t("This account is deactivated")}
          {result.reason === "space_access_required" &&
            t("This user does not have access to this space")}
          {result.reason === "page_restrictions" && (
            <List size="sm" spacing={4}>
              {result.restrictedPages.map(({ id, title, isAncestor }) => (
                <List.Item key={id}>
                  {isAncestor
                    ? t("Restricted by ancestor page: {{title}}", {
                        title: title || t("Untitled"),
                      })
                    : t("This user lacks permission on the current page")}
                </List.Item>
              ))}
            </List>
          )}
        </Alert>
      )}
    </Stack>
  );
}
