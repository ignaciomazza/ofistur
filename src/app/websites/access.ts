import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { resolveAuth } from "@/lib/auth";

export const getWebsiteBackofficeAuth = cache(async () => {
  const [requestHeaders, requestCookies] = await Promise.all([
    headers(),
    cookies(),
  ]);
  return resolveAuth({
    headers: {
      authorization: requestHeaders.get("authorization") ?? undefined,
    },
    cookies: Object.fromEntries(
      requestCookies.getAll().map(({ name, value }) => [name, value]),
    ),
  });
});
