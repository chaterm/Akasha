import { Button, Divider, Group, Modal, Stack } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import React, { useId, useState } from "react";
import { useAddSpaceMemberMutation } from "@/features/space/queries/space-query.ts";
import {
  OrgTreePicker,
  type SelectedMember,
} from "@/features/space/components/org-tree-picker.tsx";
import { SpaceMemberRole } from "@/features/space/components/space-member-role.tsx";
import { SpaceRole } from "@/lib/types.ts";
import { useTranslation } from "react-i18next";

interface AddSpaceMemberModalProps {
  spaceId: string;
  allowCollaborator?: boolean;
}
export default function AddSpaceMembersModal({
  spaceId,
  allowCollaborator,
}: AddSpaceMemberModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const [opened, { open, close }] = useDisclosure(false);
  const [members, setMembers] = useState<SelectedMember[]>([]);
  const [role, setRole] = useState<string>(SpaceRole.WRITER);
  const addSpaceMemberMutation = useAddSpaceMemberMutation();

  const handleSubmit = async () => {
    const userIds = members.filter((m) => m.type === "user").map((m) => m.id);
    const groupIds = members.filter((m) => m.type === "group").map((m) => m.id);

    await addSpaceMemberMutation.mutateAsync({
      spaceId,
      userIds,
      groupIds,
      role,
    });
    close();
  };

  return (
    <>
      <Button onClick={open}>{t("Add space members")}</Button>
      <Modal.Root opened={opened} onClose={close} size="lg">
        <Modal.Overlay />
        <Modal.Content aria-labelledby={titleId}>
          <Modal.Header>
            <Modal.Title id={titleId}>{t("Add space members")}</Modal.Title>
            <Modal.CloseButton aria-label={t("Close")} />
          </Modal.Header>
          <Modal.Body>
            <Divider size="xs" mb="xs" />

            <Stack>
              <OrgTreePicker value={members} onChange={setMembers} />
              <SpaceMemberRole
                onSelect={setRole}
                defaultRole={role}
                allowCollaborator={allowCollaborator}
                label={t("Select role")}
              />
            </Stack>

            <Group justify="flex-end" mt="md">
              <Button onClick={handleSubmit} type="submit">
                {t("Add")}
              </Button>
            </Group>
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
    </>
  );
}
