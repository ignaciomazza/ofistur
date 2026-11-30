#!/usr/bin/env node
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { localWebsiteEnvironment } from "./websites-local.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
export const GROUPS_LOCAL_DATABASE = "ofistur_groups_local";
const owner = "ofistur:groups:local-only:v1";

export function localGroupsEnvironment(projectRoot, shellEnv, username) {
  // Reuse the existing isolation: remote credentials are blanked before Next/Prisma load .env.
  const env = localWebsiteEnvironment(projectRoot, shellEnv, username);
  const url = new URL(env.DATABASE_URL);
  url.pathname = `/${GROUPS_LOCAL_DATABASE}`;
  return {
    ...env,
    DATABASE_URL: url.href,
    DIRECT_URL: url.href,
    SHADOW_DATABASE_URL: url.href,
    JWT_SECRET: "ofistur-groups-local-development-only-v1",
    AFIP_ENV: "testing",
    OFISTUR_GROUPS_LOCAL_BUILD: "1",
    OFISTUR_WEBSITES_LOCAL_BUILD: "",
  };
}

export function assertLocalGroupsDatabase(env) {
  for (const key of ["DATABASE_URL", "DIRECT_URL", "SHADOW_DATABASE_URL"]) {
    const url = new URL(env[key]);
    if (
      url.protocol !== "postgresql:" ||
      url.hostname !== "127.0.0.1" ||
      url.port !== "5432" ||
      url.pathname !== `/${GROUPS_LOCAL_DATABASE}` ||
      env[key] !== env.DATABASE_URL
    )
      throw new Error(
        "La prueba de Grupales solo admite su base local dedicada.",
      );
  }
  if (env.AFIP_ENV !== "testing")
    throw new Error("La prueba local no admite ARCA de producción.");
}

async function main() {
  const env = localGroupsEnvironment(root, process.env, userInfo().username);
  assertLocalGroupsDatabase(env);
  const psql = existsSync(
    "/Applications/Postgres.app/Contents/Versions/18/bin/psql",
  )
    ? "/Applications/Postgres.app/Contents/Versions/18/bin/psql"
    : "psql";
  const run = (command, args) => {
    const result = spawnSync(command, args, {
      cwd: root,
      env,
      encoding: "utf8",
    });
    if (result.status !== 0)
      throw new Error(
        result.stderr || result.stdout || "Falló la preparación local.",
      );
    return result.stdout.trim();
  };
  const query = (sql) =>
    run(psql, [
      "-h",
      "127.0.0.1",
      "-p",
      "5432",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-At",
      "-c",
      sql,
    ]);
  if (
    query(
      `SELECT 1 FROM pg_database WHERE datname = '${GROUPS_LOCAL_DATABASE}'`,
    ) !== "1"
  ) {
    query(`CREATE DATABASE "${GROUPS_LOCAL_DATABASE}"`);
    query(`COMMENT ON DATABASE "${GROUPS_LOCAL_DATABASE}" IS '${owner}'`);
  } else if (
    query(
      `SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname = '${GROUPS_LOCAL_DATABASE}'`,
    ) !== owner
  ) {
    throw new Error(
      "La base existente no pertenece a esta prueba. No se modificó.",
    );
  }
  console.log(
    run(process.execPath, [
      path.join(root, "node_modules/prisma/build/index.js"),
      "db",
      "push",
      "--skip-generate",
    ]),
  );
  console.log(
    run(process.execPath, [
      path.join(root, "node_modules/prisma/build/index.js"),
      "generate",
    ]),
  );
  const { PrismaClient } = await import("@prisma/client");
  const { default: bcrypt } = await import("bcrypt");
  const db = new PrismaClient({
    datasources: { db: { url: env.DATABASE_URL } },
  });
  try {
    const email = "groups-local@example.invalid";
    if (!(await db.user.findUnique({ where: { email } }))) {
      await db.$transaction(async (tx) => {
        const agency = await tx.agency.create({
          data: {
            name: "PRUEBA LOCAL GRUPALES",
            legal_name: "PRUEBA LOCAL - SIN EMISIÓN REAL",
            tax_id: "LOCAL-GROUPS-ONLY",
            email,
          },
        });
        await tx.user.create({
          data: {
            id_agency: agency.id_agency,
            agency_user_id: 1,
            email,
            password: await bcrypt.hash("OfisturGruposLocal2026!", 12),
            first_name: "Prueba",
            last_name: "Grupales",
            role: "gerente",
          },
        });
        await tx.agencyBillingConfig.create({
          data: {
            id_agency: agency.id_agency,
            agency_billing_config_id: 1,
            plan_key: "medio",
            billing_users: 3,
            currency: "USD",
            start_date: new Date(),
          },
        });
      });
    }
  } finally {
    await db.$disconnect();
  }
  console.log(
    "Grupales preparado en PostgreSQL local. Cuenta ficticia: groups-local@example.invalid / OfisturGruposLocal2026!",
  );
  if (process.argv.includes("--test")) {
    const result = spawnSync(
      process.execPath,
      [
        path.join(root, "node_modules/vitest/vitest.mjs"),
        "run",
        "tests/groupsDatabaseIntegration.test.ts",
        "tests/groupReceiptServiceAllocations.test.ts",
        "tests/receiptSourcePagination.test.ts",
        "tests/operationRequestKey.test.ts",
        "tests/groupsLocalEnvironment.test.ts",
        "tests/clientDeletion.test.ts",
      ],
      {
        cwd: root,
        env: {
          ...env,
          OFISTUR_GROUPS_INTEGRATION_DATABASE_URL: env.DATABASE_URL,
        },
        stdio: "inherit",
      },
    );
    process.exitCode = result.status ?? 1;
    return;
  }
  if (process.argv.includes("--setup-only")) return;
  const server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/next/dist/bin/next"),
      "dev",
      "--port",
      "3109",
    ],
    { cwd: root, env, stdio: "inherit" },
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => server.kill(signal));
  server.once("exit", (code) => {
    process.exitCode = code ?? 0;
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
