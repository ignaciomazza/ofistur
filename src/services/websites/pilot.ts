import { websiteLocalUploadsEnabled } from "./local-media-store";

type Environment = Record<string, string | undefined>;
type WebsitePilot =
  | { kind: "closed" }
  | { kind: "local" }
  | { kind: "agency"; agencyId: number };

const PRODUCTION_PILOT = { enabled: true, agencyId: 1 };

function isOfisturProduction(env: Environment): boolean {
  return (
    env.NODE_ENV === "production" &&
    (env.VERCEL === "1" || Boolean(env.VERCEL_URL)) &&
    env.VERCEL_ENV === "production" &&
    (env.VERCEL_TARGET_ENV === undefined ||
      env.VERCEL_TARGET_ENV === "production") &&
    env.VERCEL_GIT_PROVIDER === "github" &&
    env.VERCEL_GIT_REPO_OWNER === "ignaciomazza" &&
    env.VERCEL_GIT_REPO_SLUG === "ofistur" &&
    env.VERCEL_GIT_COMMIT_REF === "main" &&
    ["ofistur.com", "www.ofistur.com"].includes(
      env.VERCEL_PROJECT_PRODUCTION_URL ?? "",
    )
  );
}

/** Web access is independent of the commercial plan and its billing owner. */
export function resolveWebsitePilot(
  env: Environment = process.env,
): WebsitePilot {
  const override = env.OFISTUR_WEBSITES_PILOT_AGENCY_ID;
  if (isOfisturProduction(env)) {
    return PRODUCTION_PILOT.enabled &&
      (override === undefined || override === String(PRODUCTION_PILOT.agencyId))
      ? { kind: "agency", agencyId: PRODUCTION_PILOT.agencyId }
      : { kind: "closed" };
  }

  const hosted = Boolean(
    env.VERCEL || env.VERCEL_URL || env.VERCEL_ENV || env.VERCEL_TARGET_ENV,
  );
  const local =
    !hosted &&
    (env.NODE_ENV === "test" ||
      (env.NODE_ENV === "development" && websiteLocalUploadsEnabled(env)));
  if (!local) return { kind: "closed" };
  if (override === undefined || override === "") return { kind: "local" };

  const agencyId = Number(override);
  return /^[1-9]\d*$/.test(override) && agencyId <= 2_147_483_647
    ? { kind: "agency", agencyId }
    : { kind: "closed" };
}

export function isWebsiteAgencyEnabled(agencyId: number): boolean {
  if (!Number.isSafeInteger(agencyId) || agencyId <= 0) return false;
  const pilot = resolveWebsitePilot();
  return (
    pilot.kind === "local" ||
    (pilot.kind === "agency" && pilot.agencyId === agencyId)
  );
}
