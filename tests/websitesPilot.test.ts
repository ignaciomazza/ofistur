import { describe, expect, it } from "vitest";
import { resolveWebsitePilot } from "@/services/websites/pilot";

const markedLabEnvironment = {
  NODE_ENV: "development",
  OFISTUR_WEBSITES_LOCAL_BUILD: "1",
  OFISTUR_WEBSITES_ISOLATED_LAB: "1",
  DATABASE_URL:
    "postgresql://fixture@127.0.0.1:5432/ofistur_websites_test_local",
};

const ofisturProduction = {
  NODE_ENV: "production",
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_TARGET_ENV: "production",
  VERCEL_GIT_PROVIDER: "github",
  VERCEL_GIT_REPO_OWNER: "ignaciomazza",
  VERCEL_GIT_REPO_SLUG: "ofistur",
  VERCEL_GIT_COMMIT_REF: "main",
  VERCEL_PROJECT_PRODUCTION_URL: "ofistur.com",
};

describe("website pilot scope", () => {
  it("denies an ordinary deployment with no pilot and only opens the local lab or tests", () => {
    expect(resolveWebsitePilot({ NODE_ENV: "production" })).toEqual({
      kind: "closed",
    });
    expect(resolveWebsitePilot({ NODE_ENV: "development" })).toEqual({
      kind: "closed",
    });
    expect(resolveWebsitePilot(markedLabEnvironment)).toEqual({
      kind: "local",
    });
    expect(
      resolveWebsitePilot({
        ...markedLabEnvironment,
        OFISTUR_WEBSITES_PILOT_AGENCY_ID: "",
      }),
    ).toEqual({ kind: "local" });
    expect(
      resolveWebsitePilot({
        ...markedLabEnvironment,
        DATABASE_URL: "postgresql://fixture@127.0.0.1:5432/another_db",
      }),
    ).toEqual({ kind: "closed" });
    expect(
      resolveWebsitePilot({ ...markedLabEnvironment, NODE_ENV: "production" }),
    ).toEqual({ kind: "closed" });
    expect(resolveWebsitePilot({ NODE_ENV: "test" })).toEqual({
      kind: "local",
    });
    expect(
      resolveWebsitePilot({ ...markedLabEnvironment, VERCEL_ENV: "preview" }),
    ).toEqual({ kind: "closed" });
  });

  it.each(["0", "-1", "01", "1e0", "1.0", " 1", "1,2", "2147483648", "Mupu"])(
    "rejects malformed or multiple agency IDs even in the local lab (%s)",
    (value) => {
      expect(
        resolveWebsitePilot({
          ...markedLabEnvironment,
          OFISTUR_WEBSITES_PILOT_AGENCY_ID: value,
        }),
      ).toEqual({ kind: "closed" });
    },
  );

  it("allows an explicitly selected fixture agency in the local lab", () => {
    expect(
      resolveWebsitePilot({
        ...markedLabEnvironment,
        OFISTUR_WEBSITES_PILOT_AGENCY_ID: "71",
      }),
    ).toEqual({ kind: "agency", agencyId: 71 });
  });

  it.each(["ofistur.com", "www.ofistur.com"])(
    "enables only the agency with ID 1 for explicit Ofistur production (%s)",
    (hostname) => {
      const production = {
        ...ofisturProduction,
        VERCEL_PROJECT_PRODUCTION_URL: hostname,
      };
      expect(resolveWebsitePilot(production)).toEqual({
        kind: "agency",
        agencyId: 1,
      });
      expect(
        resolveWebsitePilot({
          ...production,
          OFISTUR_WEBSITES_PILOT_AGENCY_ID: "1",
        }),
      ).toEqual({ kind: "agency", agencyId: 1 });
    },
  );

  it.each(["", "0", "2", "1,2", "Mupu"])(
    "closes production when disabled or when an override would select another agency (%s)",
    (value) => {
      expect(
        resolveWebsitePilot({
          ...ofisturProduction,
          OFISTUR_WEBSITES_PILOT_AGENCY_ID: value,
        }),
      ).toEqual({ kind: "closed" });
    },
  );

  it.each([
    ["preview", { VERCEL_ENV: "preview" }],
    ["custom Vercel environment", { VERCEL_TARGET_ENV: "staging" }],
    ["development", { NODE_ENV: "development" }],
    ["fork", { VERCEL_GIT_REPO_OWNER: "fork-owner" }],
    ["different repository", { VERCEL_GIT_REPO_SLUG: "ofistur-fork" }],
    ["different production branch", { VERCEL_GIT_COMMIT_REF: "release-test" }],
    [
      "different project",
      { VERCEL_PROJECT_PRODUCTION_URL: "ofistur-clone.vercel.app" },
    ],
    [
      "lookalike project",
      { VERCEL_PROJECT_PRODUCTION_URL: "ofistur.com.example.invalid" },
    ],
    ["missing platform metadata", { VERCEL: undefined }],
  ])("does not inherit Ofistur's pilot on %s", (_case, overrides) => {
    const context = { ...ofisturProduction, ...overrides };
    expect(resolveWebsitePilot(context)).toEqual({ kind: "closed" });
    expect(
      resolveWebsitePilot({
        ...context,
        OFISTUR_WEBSITES_PILOT_AGENCY_ID: "1",
      }),
    ).toEqual({ kind: "closed" });
  });
});
