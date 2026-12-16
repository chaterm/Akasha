import { useState } from "react";
import {
  Button,
  Indicator,
  Loader,
  Modal,
  Stack,
  Tabs,
  Text,
  Center,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconWorld, IconLock } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { extractPageSlugId } from "@/lib";
import { usePageQuery } from "@/features/page/queries/page-query";
import { usePageRestrictionInfoQuery } from "@/ee/page-permission/queries/page-permission-query";
import { PagePermissionTab } from "@/ee/page-permission";
import { PublishTab } from "./publish-tab";
import { PageAccessCheckTab } from "./page-access-check-tab";
import { useShareForPageQuery } from "@/features/share/queries/share-query";
import { useShareExpired } from "@/features/share/hooks/use-share-expired";
import { useHasFeature } from "@/ee/hooks/use-feature";
import { Feature } from "@/ee/features";
import { useAtom } from "jotai";
import { workspaceAtom } from "@/features/user/atoms/current-user-atom";
import { useGetSpaceBySlugQuery } from "@/features/space/queries/space-query";

type PageShareModalProps = {
  readOnly?: boolean;
};

export function PageShareModal({ readOnly }: PageShareModalProps) {
  const { t } = useTranslation();
  const { pageSlug } = useParams();
  const pageSlugId = extractPageSlugId(pageSlug);
  const [opened, { open, close }] = useDisclosure(false);
  const hasPagePermissions = useHasFeature(Feature.PAGE_PERMISSIONS);
  const [activeTab, setActiveTab] = useState<string | null>(
    hasPagePermissions ? "access" : "publish",
  );

  const [workspace] = useAtom(workspaceAtom);
  const { data: page } = usePageQuery({ pageId: pageSlugId });
  const pageId = page?.id;
  const { data: space } = useGetSpaceBySlugQuery(page?.space?.slug);
  const showAccessTab =
    space && !(space.personalOwnerId && space.isDefaultPersonal === false);
  const workspaceSharingDisabled =
    workspace?.settings?.sharing?.disabled === true;
  const spaceSharingDisabled = space?.settings?.sharing?.disabled === true;
  const isRestricted = page?.permissions?.hasRestriction ?? false;

  const { data: share } = useShareForPageQuery(pageId);
  const shareExpired = useShareExpired(share?.expiresAt);
  const isPubliclyShared = !!share && !shareExpired;

  const {
    data: restrictionInfo,
    isLoading: restrictionLoading,
    isSuccess: restrictionLoaded,
    fetchStatus: restrictionFetchStatus,
  } = usePageRestrictionInfoQuery(
    opened && hasPagePermissions && showAccessTab ? pageId : undefined,
  );
  const showAccessCheckTab =
    showAccessTab &&
    hasPagePermissions &&
    restrictionLoaded &&
    restrictionFetchStatus === "idle" &&
    restrictionInfo?.userAccess.canEdit &&
    !page?.permissions?.assignedOnly;
  const visibleTab = !showAccessTab
    ? "publish"
    : activeTab === "check-access" && !showAccessCheckTab
      ? "access"
      : activeTab;

  return (
    <>
      <Button
        style={{ border: "none" }}
        size="compact-sm"
        leftSection={
          isRestricted ? (
            <Indicator color="red" offset={5} withBorder>
              <IconLock size={20} stroke={1.5} />
            </Indicator>
          ) : isPubliclyShared ? (
            <Indicator color="green" offset={5} withBorder>
              <IconWorld size={20} stroke={1.5} />
            </Indicator>
          ) : null
        }
        variant="default"
        onClick={() => {
          setActiveTab(
            isPubliclyShared || !hasPagePermissions ? "publish" : "access",
          );
          open();
        }}
      >
        {t("Permissions")}
      </Button>

      <Modal
        opened={opened}
        onClose={close}
        title={t("Permissions")}
        size={600}
        closeButtonProps={{ "aria-label": t("Close") }}
      >
        <Tabs value={visibleTab} color="dark" onChange={setActiveTab}>
          <Tabs.List mb="md">
            {showAccessTab && <Tabs.Tab value="access">{t("Access")}</Tabs.Tab>}
            <Tabs.Tab
              value="publish"
              rightSection={
                isPubliclyShared ? (
                  <Indicator color="green" size={8} processing />
                ) : null
              }
            >
              {t("Publish")}
            </Tabs.Tab>
            {showAccessCheckTab && (
              <Tabs.Tab value="check-access">{t("Permission check")}</Tabs.Tab>
            )}
          </Tabs.List>

          {showAccessTab && (
            <Tabs.Panel value="access">
              {!hasPagePermissions ? (
                <Stack align="center" py="md">
                  <IconLock size={20} stroke={1.5} />
                  <Text size="sm" ta="center" fw={500}>
                    {t("Page permissions")}
                  </Text>
                  <Text size="sm" c="dimmed" ta="center">
                    {t(
                      "Control who can view and edit individual pages. Available with an enterprise license.",
                    )}
                  </Text>
                </Stack>
              ) : restrictionLoading || !pageId || !restrictionInfo ? (
                <Center py="xl">
                  <Loader size="sm" />
                </Center>
              ) : (
                <PagePermissionTab
                  pageId={pageId}
                  spaceSlug={space.slug}
                  restrictionInfo={restrictionInfo}
                />
              )}
            </Tabs.Panel>
          )}

          <Tabs.Panel value="publish">
            <PublishTab
              pageId={pageId}
              spaceSlug={page?.space?.slug}
              readOnly={readOnly || !space || page?.permissions?.assignedOnly}
              isRestricted={isRestricted}
              workspaceSharingDisabled={workspaceSharingDisabled}
              spaceSharingDisabled={spaceSharingDisabled}
            />
          </Tabs.Panel>

          {showAccessCheckTab && pageId && (
            <Tabs.Panel value="check-access" keepMounted={false}>
              <PageAccessCheckTab key={pageId} pageId={pageId} />
            </Tabs.Panel>
          )}
        </Tabs>
      </Modal>
    </>
  );
}
