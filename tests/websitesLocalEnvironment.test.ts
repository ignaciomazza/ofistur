import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertLocalWebsiteDatabase,
  localWebsiteEnvironment,
} from "../scripts/websites-local.mjs";

describe("website local environment isolation", () => {
  it("blocks credentials from Next/Prisma env files and inherited shell", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "websites-env-"));
    try {
      mkdirSync(path.join(directory, "prisma"));
      for (const [i, filename] of [
        ".env",
        ".env.local",
        ".env.development",
        ".env.development.local",
        ".env.production",
        ".env.production.local",
        ".env.test",
        ".env.test.local",
        "prisma/.env",
      ].entries()) {
        writeFileSync(
          path.join(directory, filename),
          `export REMOTE_KEY_${i}="private-token"\nCOLON_KEY_${i}: "private-token"\nDATABASE_URL=postgresql://remote.example/live\n`,
        );
      }
      const env = localWebsiteEnvironment(
        directory,
        {
          PATH: "/test/bin",
          DATABASE_URL: "postgresql://remote.example/live",
          JWT_SECRET: "live-secret",
          AWS_PROFILE: "production",
          ARCA_SECRETS_KEY: "live-key",
          NODE_OPTIONS: "--require=/external/module",
        },
        "local-user",
      );
      expect(env.PATH).toBe("/test/bin");
      expect(Object.values(env)).not.toContain("private-token");
      expect(Object.values(env)).not.toContain("live-secret");
      expect(env).not.toHaveProperty("AWS_PROFILE");
      expect(env).not.toHaveProperty("ARCA_SECRETS_KEY");
      expect(env).not.toHaveProperty("NODE_OPTIONS");
      for (let i = 0; i < 9; i++) {
        expect(env[`REMOTE_KEY_${i}`]).toBe("");
        expect(env[`COLON_KEY_${i}`]).toBe("");
      }
      expect(() => assertLocalWebsiteDatabase(env)).not.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    "postgresql://127.0.0.1:5432/postgres",
    "postgresql://127.0.0.1:5432/ofistur_websites_editor_local",
    "postgresql://remote.example:5432/ofistur_websites_local",
    "postgresql://127.0.0.1:5433/ofistur_websites_local",
  ])(
    "refuses any other migration or runtime destination: %s",
    (destination) => {
      const env = {
        DATABASE_URL: destination,
        DIRECT_URL: destination,
        SHADOW_DATABASE_URL: destination,
      };
      expect(() => assertLocalWebsiteDatabase(env)).toThrow();
    },
  );
});
