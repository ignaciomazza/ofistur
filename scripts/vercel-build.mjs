import { spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BUILD_ONLY_DATABASE =
  "postgresql://ofistur_build@127.0.0.1:1/ofistur_build_disabled?connect_timeout=1";

export function ofisturReleaseMode(env, lab = false) {
  const hosted = env.VERCEL === "1" || Boolean(env.VERCEL_URL);
  if (lab && !hosted) return "lab";
  if (!hosted || lab || !env.VERCEL_ENV) {
    throw new Error("Falta identificar el entorno de Vercel de este build.");
  }
  if (env.VERCEL_ENV !== "production") return "preview";
  if (
    (env.VERCEL_TARGET_ENV && env.VERCEL_TARGET_ENV !== "production") ||
    env.VERCEL_GIT_PROVIDER !== "github" ||
    env.VERCEL_GIT_REPO_OWNER !== "ignaciomazza" ||
    env.VERCEL_GIT_REPO_SLUG !== "ofistur" ||
    env.VERCEL_GIT_COMMIT_REF !== "main" ||
    !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA || "") ||
    !["ofistur.com", "www.ofistur.com"].includes(env.VERCEL_PROJECT_PRODUCTION_URL)
  ) {
    throw new Error("El build no corresponde a main de Ofistur en el proyecto de producción.");
  }
  return "production";
}

export function releaseDatabaseUrls(env, mode) {
  const urls = [env.DATABASE_URL, env.DIRECT_URL];
  const parsed = urls.map((value) => {
    try { return new URL(value); }
    catch { throw new Error("Configurá DATABASE_URL y DIRECT_URL para validar el destino del despliegue."); }
  });
  const [runtime, direct] = parsed;
  if (parsed.some((url) => !["postgresql:", "postgres:"].includes(url.protocol))) {
    throw new Error("Las conexiones del release deben usar PostgreSQL.");
  }
  if (mode === "lab") {
    if (
      parsed.some((url) => url.hostname !== "127.0.0.1" || url.port !== "55584") ||
      !/^\/ofistur_release_[a-z0-9_]+$/.test(direct.pathname) ||
      runtime.pathname !== direct.pathname
    ) {
      throw new Error("El laboratorio sólo admite su base temporal en 127.0.0.1:55584.");
    }
  } else if (
    direct.pathname !== "/defaultdb" ||
    parsed.some((url) => (
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.searchParams.get("sslmode") !== "require"
    ))
  ) {
    throw new Error("La conexión directa debe apuntar a defaultdb y usar TLS, igual que runtime.");
  }
  return { runtimeUrl: urls[0], directUrl: urls[1], expectedDatabase: direct.pathname.slice(1) };
}

function run(command, args, env) {
  const result = spawnSync(command, args, { env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Falló ${args[1] ?? args[0]} (${result.status ?? result.signal}).`);
}

function compileEnvironment(env) {
  const retained = new Set([
    "PATH", "TMPDIR", "CI", "NODE_OPTIONS", "NEXT_FONT_GOOGLE_MOCKED_RESPONSES",
    "VERCEL", "VERCEL_ENV", "VERCEL_TARGET_ENV", "VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL",
  ]);
  const inherited = Object.fromEntries(Object.entries(env).filter(
    ([key]) => retained.has(key) || key.startsWith("NEXT_PUBLIC_") || key.startsWith("VERCEL_GIT_"),
  ));
  return {
    ...inherited,
    NEXT_TELEMETRY_DISABLED: "1",
    JWT_SECRET: "ofistur-build-isolated-placeholder",
    DATABASE_URL: BUILD_ONLY_DATABASE,
    DIRECT_URL: BUILD_ONLY_DATABASE,
    SHADOW_DATABASE_URL: BUILD_ONLY_DATABASE,
  };
}

async function verifySameDatabase({ runtimeUrl, directUrl, expectedDatabase }) {
  const { PrismaClient } = await import("@prisma/client");
  const open = (url) => new PrismaClient({ datasources: { db: { url } } });
  const runtime = open(runtimeUrl);
  const direct = open(directUrl);
  try {
    const identify = (client) => client.$queryRaw`
      SELECT current_database() AS db, current_schema() AS schema, pg_is_in_recovery() AS replica,
        to_regclass('public."_prisma_migrations"') IS NOT NULL AS has_history,
        to_regclass('public."Agency"') IS NOT NULL AS has_agency
    `;
    const [[app], [admin]] = await Promise.all([identify(runtime), identify(direct)]);
    if ([app, admin].some((db) => !db || db.db !== expectedDatabase || db.schema !== "public" ||
        db.replica || !db.has_history || !db.has_agency)) {
      throw new Error("Runtime y administración deben apuntar a la base primaria esperada con historial existente.");
    }
    const scope = randomInt(1, 2 ** 31 - 1);
    const nonce = randomInt(1, 2 ** 31 - 1);
    // Un bloqueo transaccional prueba que ambos DSN comparten la misma base
    // incluso cuando el pool utiliza un nombre de conexión diferente.
    await direct.$transaction(async (transaction) => {
      const [owner] = await transaction.$queryRaw`
        SELECT pg_try_advisory_xact_lock(${scope}::int, ${nonce}::int) AS locked
      `;
      const [peer] = await runtime.$queryRaw`
        SELECT pg_try_advisory_xact_lock(${scope}::int, ${nonce}::int) AS locked
      `;
      if (!owner?.locked || peer?.locked !== false) {
        throw new Error("Runtime y administración no comparten la misma base primaria.");
      }
    }, { timeout: 15000 });
    const [pending] = await direct.$queryRaw`
      SELECT count(*)::int AS total FROM "_prisma_migrations"
      WHERE finished_at IS NULL AND rolled_back_at IS NULL
    `;
    if (pending.total !== 0) throw new Error("La base tiene una migración fallida pendiente de revisión.");
  } finally {
    await Promise.all([runtime.$disconnect(), direct.$disconnect()]);
  }
}

async function main() {
  const mode = ofisturReleaseMode(process.env, process.argv.includes("--lab"));
  // Validate the declared target before compiling. Preview never reads the DSNs.
  const target = mode === "preview" ? null : releaseDatabaseUrls(process.env, mode);
  const isolated = compileEnvironment(process.env);
  const prisma = "node_modules/prisma/build/index.js";
  run(process.execPath, [prisma, "generate"], isolated);
  run(process.execPath, ["node_modules/next/dist/bin/next", "build"], isolated);
  if (!target) {
    console.log("Preview compilada sin acceso a base de datos ni migraciones.");
    return;
  }
  await verifySameDatabase(target);
  console.log("Base primaria validada. Aplicando migraciones antes del cambio de tráfico.");
  run(process.execPath, [prisma, "migrate", "deploy"], {
    ...isolated,
    DATABASE_URL: target.runtimeUrl,
    DIRECT_URL: target.directUrl,
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Falló el build de Ofistur.");
    process.exitCode = 1;
  });
}
