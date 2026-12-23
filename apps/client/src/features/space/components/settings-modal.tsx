import { Modal, Tabs, Text } from "@mantine/core";
import SpaceMembersList from "@/features/space/components/space-members.tsx";
import AddSpaceMembersModal from "@/features/space/components/add-space-members-modal.tsx";
import SpaceDetails from "@/features/space/components/space-details.tsx";
import SpaceSecuritySettings from "@/features/space/components/space-security-settings.tsx";
import { useSpaceQuery } from "@/features/space/queries/space-query.ts";
import { useSpaceAbility } from "@/features/space/permissions/use-space-ability.ts";
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from "@/features/space/permissions/permissions.type.ts";
import { useTranslation } from "react-i18next";

interface SpaceSettingsModalProps {
  spaceId: string;
  opened: boolean;
  onClose: () => void;
}

export default function SpaceSettingsModal({
  spaceId,
  opened,
  onClose,
}: SpaceSettingsModalProps) {
  const { t } = useTranslation();
  const { data: space } = useSpaceQuery(spaceId);

  const spaceRules = space?.membership?.permissions;
  const spaceAbility = useSpaceAbility(spaceRules);
  const isPrivateSpace = Boolean(
    space?.personalOwnerId && !space.isDefaultPersonal,
  );
  const canManageMembers =
    !isPrivateSpace &&
    spaceAbility.can(SpaceCaslAction.Manage, SpaceCaslSubject.Member);
  const canManageSettings = spaceAbility.can(
    SpaceCaslAction.Manage,
    SpaceCaslSubject.Settings,
  );
  const showMembers =
    Boolean(space) &&
    spaceAbility.can(SpaceCaslAction.Read, SpaceCaslSubject.Member);
  const showSecurity = !isPrivateSpace && canManageSettings;
  const defaultTab = showMembers && !isPrivateSpace ? "members" : "general";

  return (
    <>
      <Modal.Root
        opened={opened}
        onClose={onClose}
        size={600}
        padding="xl"
        yOffset="10dvh"
        xOffset={0}
        styles={{ content: { display: "flex", flexDirection: "column" } }}
      >
        <Modal.Overlay />
        <Modal.Content>
          <Modal.Header py={0}>
            <Modal.Title>
              <Text fw={500} lineClamp={1}>
                {space?.name}
              </Text>
            </Modal.Title>
            <Modal.CloseButton aria-label={t("Close")} />
          </Modal.Header>
          <Modal.Body h={632} mih={0}>
            <Tabs
              h="100%"
              style={{
                display: "grid",
                gridTemplateRows: "auto minmax(0, 1fr)",
              }}
              styles={{ panel: { overflowY: "auto" } }}
              color="dark"
              key={`${space?.id ?? spaceId}-${defaultTab}`}
              defaultValue={defaultTab}
            >
              <Tabs.List>
                <Tabs.Tab fw={500} value="general">
                  {t("Settings")}
                </Tabs.Tab>
                {showMembers && (
                  <Tabs.Tab fw={500} value="members">
                    {t("Members")}
                  </Tabs.Tab>
                )}
                {showSecurity && (
                  <Tabs.Tab fw={500} value="security">
                    {t("Security")}
                  </Tabs.Tab>
                )}
              </Tabs.List>

              <Tabs.Panel value="general" pr={8}>
                <SpaceDetails
                  spaceId={space?.id}
                  canManageSettings={canManageSettings}
                />
              </Tabs.Panel>

              {showMembers && (
                <Tabs.Panel
                  value="members"
                  style={{ display: "flex", flexDirection: "column" }}
                >
                  <SpaceMembersList
                    spaceId={space.id}
                    personalOwnerId={space.personalOwnerId}
                    readOnly={!canManageMembers}
                    action={
                      canManageMembers ? (
                        <AddSpaceMembersModal
                          spaceId={space.id}
                          allowCollaborator={!space.personalOwnerId}
                        />
                      ) : undefined
                    }
                  />
                </Tabs.Panel>
              )}

              {showSecurity && (
                <Tabs.Panel value="security" pr={8}>
                  <SpaceSecuritySettings space={space} />
                </Tabs.Panel>
              )}
            </Tabs>
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
    </>
  );
}
