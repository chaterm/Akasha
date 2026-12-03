import React, { useMemo, useState } from "react";
import { useDebouncedValue } from "@mantine/hooks";
import { Group, Select, SelectProps, Text } from "@mantine/core";
import { useGetSpacesQuery } from "@/features/space/queries/space-query.ts";
import { ISpace } from "../../types/space.types";
import { useTranslation } from "react-i18next";
import { CustomAvatar } from "@/components/ui/custom-avatar.tsx";
import { AvatarIconType } from "@/features/attachments/types/attachment.types.ts";

interface SpaceSelectProps {
  onChange: (value: ISpace) => void;
  value?: string;
  label?: string;
  width?: number;
  opened?: boolean;
  clearable?: boolean;
  onClear?: () => void;
  canEditPages?: boolean;
}

const renderSelectOption: SelectProps["renderOption"] = ({ option }) => (
  <Group gap="sm" wrap="nowrap">
    <CustomAvatar
      name={option.label}
      avatarUrl={option?.["icon"]}
      type={AvatarIconType.SPACE_ICON}
      color="initials"
      variant="filled"
      size={20}
    />
    <div>
      <Text size="sm" lineClamp={1}>
        {option.label}
      </Text>
    </div>
  </Group>
);

export function SpaceSelect({
  onChange,
  label,
  value,
  width,
  opened,
  clearable,
  onClear,
  canEditPages,
}: SpaceSelectProps) {
  const { t } = useTranslation();
  const [searchValue, setSearchValue] = useState("");
  const [debouncedQuery] = useDebouncedValue(searchValue, 500);
  const { data: spaces, isLoading } = useGetSpacesQuery({
    query: debouncedQuery,
    limit: 50,
    canEditPages,
  });

  const options = useMemo(
    () =>
      (spaces?.items ?? [])
        .filter((space: ISpace) => space.slug !== value)
        .map((space: ISpace) => ({
          label: space.name,
          value: space.slug,
          icon: space.logo,
          space,
        })),
    [spaces, value],
  );

  return (
    <Select
      data={options}
      renderOption={renderSelectOption}
      maxDropdownHeight={300}
      placeholder={t("Search for spaces")}
      searchable
      searchValue={searchValue}
      onSearchChange={setSearchValue}
      clearable={clearable}
      variant="filled"
      onChange={(slug) => {
        if (!slug) {
          onClear?.();
          return;
        }
        const space = options.find((option) => option.value === slug)?.space;
        if (space) onChange(space);
      }}
      onClick={(e) => e.stopPropagation()}
      nothingFoundMessage={t("No space found")}
      limit={50}
      checkIconPosition="right"
      comboboxProps={{
        width,
        withinPortal: true,
        position: "bottom",
        keepMounted: false,
        dropdownPadding: 0,
      }}
      dropdownOpened={opened}
    />
  );
}
