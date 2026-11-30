import { describe, expect, it } from "vitest";
import { ofisturReleaseMode, releaseDatabaseUrls } from "../scripts/vercel-build.mjs";

const production = {
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_TARGET_ENV: "production",
  VERCEL_GIT_PROVIDER: "github",
  VERCEL_GIT_REPO_OWNER: "ignaciomazza",
  VERCEL_GIT_REPO_SLUG: "ofistur",
  VERCEL_GIT_COMMIT_REF: "main",
  VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
  VERCEL_PROJECT_PRODUCTION_URL: "ofistur.com",
};

describe("pipeline de publicación de Ofistur", () => {
  it("sólo habilita migraciones automáticas para la producción GitHub de este proyecto", () => {
    expect(ofisturReleaseMode(production)).toBe("production");
    expect(() => ofisturReleaseMode({ ...production, VERCEL_GIT_COMMIT_REF: "other" })).toThrow();
    expect(() => ofisturReleaseMode({ ...production, VERCEL_PROJECT_PRODUCTION_URL: "otro.test" })).toThrow();
    expect(() => ofisturReleaseMode({ ...production, VERCEL_TARGET_ENV: "other" })).toThrow();
    expect(ofisturReleaseMode({ ...production, VERCEL_ENV: "preview" })).toBe("preview");
  });

  it("admite el nombre de pool existente y exige defaultdb y TLS en producción", () => {
    const pool = "postgresql://qa@db.example.invalid:25061/ofistur-app?sslmode=require";
    const direct = "postgresql://qa@db.example.invalid:25060/defaultdb?sslmode=require";
    expect(releaseDatabaseUrls({ DATABASE_URL: pool, DIRECT_URL: direct }, "production"))
      .toEqual({ runtimeUrl: pool, directUrl: direct, expectedDatabase: "defaultdb" });
    expect(() => releaseDatabaseUrls({ DATABASE_URL: pool, DIRECT_URL: pool }, "production")).toThrow();
    expect(() => releaseDatabaseUrls({ DATABASE_URL: pool, DIRECT_URL: direct.replace("?sslmode=require", "") }, "production")).toThrow();
  });

  it("restringe el modo laboratorio a la instancia y el nombre esperados", () => {
    const url = "postgresql://qa@127.0.0.1:55584/ofistur_release_pipeline";
    expect(ofisturReleaseMode({}, true)).toBe("lab");
    expect(() => ofisturReleaseMode(production, true)).toThrow();
    expect(releaseDatabaseUrls({ DATABASE_URL: url, DIRECT_URL: url }, "lab").expectedDatabase)
      .toBe("ofistur_release_pipeline");
    expect(() => releaseDatabaseUrls({ DATABASE_URL: url.replace("55584", "5432"), DIRECT_URL: url }, "lab")).toThrow();
  });
});
