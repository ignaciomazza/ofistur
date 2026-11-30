#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";

const root = fileURLToPath(new URL("..", import.meta.url));
export const LOCAL_DATABASE = "ofistur_websites_local";
export const ISOLATED_DATABASE = "ofistur_websites_test_local";
const databaseOwner = "ofistur:websites:local-only:v1";
const port = 3108;
const email = "websites-local@example.invalid";
const password = "OfisturLocal2026!";

// Next and Prisma load .env files themselves. Predefine every key with an empty
// value so neither can import real credentials, then supply only local settings.
/** @returns {Record<string, string>} */
export function localWebsiteEnvironment(
  projectRoot,
  shellEnv,
  username,
  { isolated = false, dnsPort = "" } = {},
) {
  const env = {};
  for (const key of [
    "PATH",
    "HOME",
    "TMPDIR",
    "TEMP",
    "TMP",
    "SystemRoot",
    "WINDIR",
    "LANG",
    "LC_ALL",
    "TERM",
    "COLORTERM",
  ]) {
    if (shellEnv[key] !== undefined) env[key] = shellEnv[key];
  }
  for (const name of [
    ".env",
    ".env.local",
    ".env.development",
    ".env.development.local",
    ".env.production",
    ".env.production.local",
    ".env.test",
    ".env.test.local",
    "prisma/.env",
  ]) {
    const filename = path.join(projectRoot, name);
    if (!existsSync(filename)) continue;
    const contents = readFileSync(filename, "utf8");
    for (const match of contents.matchAll(
      /^\s*(?:export\s+)?([\w.-]+)(?:\s*=|:\s+)/gm,
    )) {
      env[match[1]] = "";
    }
  }
  const database = new URL(
    `postgresql://127.0.0.1:5432/${isolated ? ISOLATED_DATABASE : LOCAL_DATABASE}`,
  );
  database.username = username;
  database.searchParams.set("connection_limit", "4");
  database.searchParams.set("connect_timeout", "3");
  return {
    ...env,
    NODE_ENV: "development",
    OFISTUR_WEBSITES_LOCAL_BUILD: "1",
    OFISTUR_WEBSITES_ISOLATED_LAB: isolated ? "1" : "0",
    OFISTUR_WEBSITES_PILOT_AGENCY_ID:
      shellEnv.OFISTUR_WEBSITES_PILOT_AGENCY_ID ?? "",
    OFISTUR_WEBSITES_DOMAIN_LOCAL_PORT: String(port),
    OFISTUR_WEBSITES_LOCAL_DNS_PORT: dnsPort,
    WEBSITES_BACKOFFICE_HOSTS: "127.0.0.1,localhost",
    DATABASE_URL: database.href,
    DIRECT_URL: database.href,
    SHADOW_DATABASE_URL: database.href,
    PRISMA_USE_DIRECT_IN_DEV: "false",
    JWT_SECRET: "ofistur-websites-local-only-development-secret-v1",
    NEXT_TELEMETRY_DISABLED: "1",
    AWS_EC2_METADATA_DISABLED: "true",
    SPACES_ENDPOINT: "http://127.0.0.1:1",
    SPACES_REGION: "us-east-1",
    SPACES_BUCKET: "websites-local-disabled",
    SPACES_FILES_BUCKET: "websites-local-disabled",
    SPACES_ACCESS_KEY: "local-only",
    SPACES_ACCES_KEY: "local-only",
    SPACES_SECRET_KEY: "local-only",
    AFIP_ENV: "testing",
    PGCONNECT_TIMEOUT: "3",
  };
}

export function assertLocalWebsiteDatabase(env) {
  const database =
    env.OFISTUR_WEBSITES_ISOLATED_LAB === "1"
      ? ISOLATED_DATABASE
      : LOCAL_DATABASE;
  for (const key of ["DATABASE_URL", "DIRECT_URL", "SHADOW_DATABASE_URL"]) {
    const url = new URL(env[key]);
    if (
      url.protocol !== "postgresql:" ||
      url.hostname !== "127.0.0.1" ||
      url.port !== "5432" ||
      url.pathname !== `/${database}` ||
      env[key] !== env.DATABASE_URL
    )
      throw new Error(
        "El entorno de webs solo admite su base local de pruebas.",
      );
  }
}

function run(command, args, env, capture = false) {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      capture
        ? result.stderr?.trim() ||
          result.error?.message ||
          "No se pudo consultar PostgreSQL local."
        : "No se completó la preparación local. No se inició el servidor.",
    );
  }
  return result.stdout?.trim();
}

async function checkPort() {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", () =>
      reject(
        new Error(
          `El puerto ${port} está ocupado. Cerrá el servidor anterior antes de volver a iniciar.`,
        ),
      ),
    );
    server.listen(port, "127.0.0.1", () => server.close(resolve));
  });
}

async function main() {
  const setupOnly = process.argv.includes("--setup-only");
  const isolated = process.argv.includes("--isolated");
  const dnsPort =
    process.argv.find((arg) => arg.startsWith("--dns-port="))?.split("=")[1] ??
    "";
  if (
    dnsPort &&
    (!/^\d{1,5}$/.test(dnsPort) ||
      Number(dnsPort) < 1 ||
      Number(dnsPort) > 65535)
  )
    throw new Error("Indicá un puerto local válido para el adaptador DNS.");
  const database = isolated ? ISOLATED_DATABASE : LOCAL_DATABASE;
  const username = userInfo().username;
  const env = localWebsiteEnvironment(root, process.env, username, {
    isolated,
    dnsPort,
  });
  assertLocalWebsiteDatabase(env);
  if (!setupOnly) await checkPort();
  const bundledPsql =
    "/Applications/Postgres.app/Contents/Versions/18/bin/psql";
  const psql = existsSync(bundledPsql) ? bundledPsql : "psql";
  const query = (sql) =>
    run(
      psql,
      [
        "-h",
        "127.0.0.1",
        "-p",
        "5432",
        "-U",
        username,
        "-d",
        "postgres",
        "-w",
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-At",
        "-c",
        sql,
      ],
      env,
      true,
    );
  console.log(`\nPreparando ${database} en PostgreSQL local (127.0.0.1:5432).`);
  const exists = query(
    `SELECT 1 FROM pg_database WHERE datname = '${database}'`,
  );
  if (exists !== "1") {
    query(`CREATE DATABASE "${database}"`);
    query(`COMMENT ON DATABASE "${database}" IS '${databaseOwner}'`);
  } else if (
    query(
      `SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = '${database}'`,
    ) !== databaseOwner
  ) {
    throw new Error(
      "Ya existe una base con ese nombre que no pertenece a este laboratorio. No se modificó.",
    );
  }
  // This sandbox starts from the current schema, without replaying historical
  // production migrations. Never force reset or accept destructive changes.
  if (isolated || exists !== "1" || setupOnly)
    run(
      process.execPath,
      [
        path.join(root, "node_modules/prisma/build/index.js"),
        "db",
        "push",
        "--skip-generate",
      ],
      env,
    );
  if (!isolated && exists === "1" && !setupOnly) {
    const schema = run(
      psql,
      [
        "-h",
        "127.0.0.1",
        "-p",
        "5432",
        "-U",
        username,
        "-d",
        database,
        "-w",
        "-X",
        "-At",
        "-c",
        `
      SELECT (to_regclass('public."WebPackage"') IS NOT NULL AND to_regclass('public."WebsiteDomain"') IS NOT NULL)::int
    `,
      ],
      env,
      true,
    );
    if (schema !== "1")
      throw new Error(
        "El laboratorio necesita las migraciones de paquetes y dominios. Para probar en una base separada, usá npm run dev:websites -- --isolated.",
      );
  }
  run(
    process.execPath,
    [path.join(root, "node_modules/prisma/build/index.js"), "generate"],
    env,
  );
  run(
    process.execPath,
    [path.join(root, "scripts/check-prisma-db-alignment.js")],
    env,
  );

  const { PrismaClient } = await import("@prisma/client");
  const { default: bcrypt } = await import("bcrypt");
  const db = new PrismaClient({
    datasources: { db: { url: env.DATABASE_URL } },
  });
  try {
    if (!(await db.user.findUnique({ where: { email } }))) {
      const hash = await bcrypt.hash(password, 10);
      await db.agency.create({
        data: {
          name: "Mupu · prueba local",
          legal_name: "Agencia ficticia de prueba",
          tax_id: "LOCAL-WEBSITES-ONLY",
          users: {
            create: {
              email,
              password: hash,
              role: "gerente",
              first_name: "Prueba",
              last_name: "Local",
              agency_user_id: 1,
            },
          },
        },
      });
    }
  } finally {
    await db.$disconnect();
  }
  console.log(
    `\nEntorno local listo. Los borradores se conservan al reiniciar.\nEmail: ${email}\nContraseña de prueba: ${password}\n`,
  );
  if (setupOnly) return;
  console.log(
    `Abrí http://127.0.0.1:${port}/websites\nDetener: Ctrl+C. Publicar aquí solo afecta a la web local.\n`,
  );
  const server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/next/dist/bin/next"),
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: root,
      env,
      stdio: "inherit",
    },
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => server.kill(signal));
  server.once("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.once("exit", (code) => {
    process.exitCode = code ?? 0;
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(
      `\n${error.message}\nEste comando necesita PostgreSQL local encendido. No utiliza una base remota como alternativa.`,
    );
    process.exitCode = 1;
  });
}
