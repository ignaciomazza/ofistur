import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { resolveAuth } from "@/lib/auth";
import { canManageGroupConfig } from "@/lib/groups/apiShared";

export default async function GroupConfigLayout({ children }: { children: ReactNode }) {
  const store = await cookies();
  const auth = await resolveAuth({
    headers: {},
    cookies: Object.fromEntries(store.getAll().map(({ name, value }) => [name, value])),
  });
  if (!auth) redirect("/login");
  if (!canManageGroupConfig(auth.role)) redirect("/groups");
  return children;
}
