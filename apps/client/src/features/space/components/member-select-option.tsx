import { Group, Text, type ComboboxItem } from "@mantine/core";
import { CustomAvatar } from "@/components/ui/custom-avatar";
import { IconGroupCircle } from "@/components/icons/icon-people-circle";

type MemberOption = ComboboxItem & {
  type?: "user" | "group";
  name?: string;
  email?: string;
  avatarUrl?: string;
};

export function renderMemberOption({ option }: { option: MemberOption }) {
  const name = option.name ?? option.label;
  return (
    <Group gap="sm" wrap="nowrap" miw={0}>
      {option.type === "group" ? (
        <IconGroupCircle />
      ) : (
        <CustomAvatar avatarUrl={option.avatarUrl} size={20} name={name} />
      )}
      <div style={{ minWidth: 0 }}>
        <Text size="sm" truncate>
          {name}
        </Text>
        {option.email && (
          <Text size="xs" c="dimmed" truncate>
            {option.email}
          </Text>
        )}
      </div>
    </Group>
  );
}
