import React from "react";
import { Group } from "@mantine/core";
import classes from "./auth.module.css";
import { BrandWordmark } from "@/components/common/brand-logo.tsx";

type AuthLayoutProps = {
  children: React.ReactNode;
};

export function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <>
      <Group justify="center" className={classes.logo}>
        <BrandWordmark width={144} height={39} style={{ objectFit: "contain" }} />
      </Group>
      <main>{children}</main>
    </>
  );
}
