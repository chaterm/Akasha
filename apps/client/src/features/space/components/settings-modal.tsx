import { Modal, Tabs, rem, ScrollArea, Text } from "@mantine/core";
import SpaceMembersList from "@/features/space/components/space-members.tsx";
import AddSpaceMembersModal from "@/features/space/components/add-space-members-modal.tsx";
import React from "react";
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
  const { data: space, isLoading } = useSpaceQuery(spaceId);

  const spaceRules = space?.membership?.permissions;
  const spaceAbility = useSpaceAbility(spaceRules);
  const canInviteMembers =
    space &&
    (!space.personalOwnerId || space.isDefaultPersonal) &&
    spaceAbility.can(SpaceCaslAction.Manage, SpaceCaslSubject.Member);
  const canManageSettings = spaceAbility.can(
    SpaceCaslAction.Manage,
    SpaceCaslSubject.Settings,
  );
  const isPrivateSpace = Boolean(
    space?.personalOwnerId && !space.isDefaultPersonal,
  );
  const showMembers =
    !isPrivateSpace &&
    spaceAbility.can(SpaceCaslAction.Read, SpaceCaslSubject.Member);
  const defaultTab = showMembers ? "members" : "general";

  return (
    <>
      <Modal.Root
        opened={opened}
        onClose={onClose}
        size={600}
        padding="xl"
        yOffset="10vh"
        xOffset={0}
        mah={400}
      >
        <Modal.Overlay />
        <Modal.Content style={{ overflow: "hidden" }}>
          <Modal.Header py={0}>
            <Modal.Title>
              <Text fw={500} lineClamp={1}>
                {space?.name}
              </Text>
            </Modal.Title>
            <Modal.CloseButton aria-label={t("Close")} />
          </Modal.Header>
          <Modal.Body>
            <div style={{ height: rem(600) }}>
              <Tabs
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
                  {!isPrivateSpace && canManageSettings && (
                    <Tabs.Tab fw={500} value="security">
                      {t("Security")}
                    </Tabs.Tab>
                  )}
                </Tabs.List>

                <Tabs.Panel value="general">
                  <ScrollArea h={580} scrollbarSize={5} pr={8}>
                    <div style={{ paddingBottom: "100px" }}>
                      <SpaceDetails
                        spaceId={space?.id}
                        canManageSettings={canManageSettings}
                      />
                    </div>
                  </ScrollArea>
                </Tabs.Panel>

                {showMembers && (
                  <>
                    <Tabs.Panel value="members">
                      <SpaceMembersList
                        spaceId={space?.id}
                        personalOwnerId={space?.personalOwnerId}
                        readOnly={spaceAbility.cannot(
                          SpaceCaslAction.Manage,
                          SpaceCaslSubject.Member,
                        )}
                        action={
                          canInviteMembers ? (
                            <AddSpaceMembersModal
                              spaceId={space?.id}
                              allowCollaborator={!space?.personalOwnerId}
                            />
                          ) : undefined
                        }
                      />
                    </Tabs.Panel>

                    <Tabs.Panel value="security">
                      <ScrollArea h={580} scrollbarSize={5} pr={8}>
                        <div style={{ paddingBottom: "100px" }}>
                          <SpaceSecuritySettings
                            space={space}
                            readOnly={spaceAbility.cannot(
                              SpaceCaslAction.Manage,
                              SpaceCaslSubject.Settings,
                            )}
                          />
                        </div>
                      </ScrollArea>
                    </Tabs.Panel>
                  </>
                )}
              </Tabs>
            </div>
          </Modal.Body>
        </Modal.Content>
      </Modal.Root>
    </>
  );
}
