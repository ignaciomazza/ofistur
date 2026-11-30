import { describe, expect, it } from "vitest";
import {
  localGroupsEnvironment,
  assertLocalGroupsDatabase,
} from "../scripts/groups-local.mjs";

describe("isolated group integration environment", () => {
  it("uses a different database and build directory from the parallel website work", () => {
    const env = localGroupsEnvironment(
      process.cwd(),
      {
        DATABASE_URL: "postgresql://remote.example/live",
        AFIP_ENV: "production",
        ARCA_SECRETS_KEY: "production-key",
      },
      "local-user",
    );
    expect(env.DATABASE_URL).toContain("127.0.0.1:5432/ofistur_groups_local");
    expect(env.OFISTUR_GROUPS_LOCAL_BUILD).toBe("1");
    expect(env.OFISTUR_WEBSITES_LOCAL_BUILD).toBe("");
    expect(env.AFIP_ENV).toBe("testing");
    expect(Object.values(env)).not.toContain("production-key");
    expect(() => assertLocalGroupsDatabase(env)).not.toThrow();
  });
  it.each([
    "postgresql://127.0.0.1:5432/postgres",
    "postgresql://remote.example:5432/ofistur_groups_local",
    "postgresql://127.0.0.1:5432/ofistur_websites_local",
  ])("refuses to prepare or migrate %s", (url) => {
    expect(() =>
      assertLocalGroupsDatabase({
        DATABASE_URL: url,
        DIRECT_URL: url,
        SHADOW_DATABASE_URL: url,
        AFIP_ENV: "testing",
      }),
    ).toThrow();
  });
});
