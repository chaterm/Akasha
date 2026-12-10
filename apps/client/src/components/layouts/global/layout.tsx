import { UserProvider } from "@/features/user/user-provider.tsx";
import { Outlet, useMatch, useParams, useSearchParams } from "react-router-dom";
import GlobalAppShell from "@/components/layouts/global/global-app-shell.tsx";
import { PosthogUser } from "@/ee/components/posthog-user.tsx";
import { isCloud } from "@/lib/config.ts";
import { SearchSpotlight } from "@/features/search/components/search-spotlight.tsx";
import React from "react";
import { useGetSpaceBySlugQuery } from "@/features/space/queries/space-query.ts";
import { useRouteTracker } from "@/features/analytics/hooks/use-route-tracker.ts";

export default function Layout() {
  const [search] = useSearchParams();
  const documentRoute = useMatch("/s/:spaceSlug/p/:pageSlug");
  const citationFrame = window.frameElement?.hasAttribute(
    "data-citation-preview",
  );
  if (documentRoute && (citationFrame || search.get("embed") === "1")) {
    return (
      <UserProvider>
        <Outlet context={true} />
      </UserProvider>
    );
  }
  return <StandardLayout />;
}

function StandardLayout() {
  const { spaceSlug } = useParams();
  const { data: space } = useGetSpaceBySlugQuery(spaceSlug);
  useRouteTracker();

  return (
    <UserProvider>
      <GlobalAppShell>
        <Outlet />
      </GlobalAppShell>
      {isCloud() && <PosthogUser />}
      <SearchSpotlight spaceId={space?.id} />
    </UserProvider>
  );
}
