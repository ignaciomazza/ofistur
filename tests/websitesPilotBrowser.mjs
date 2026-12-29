// Run after `node scripts/websites-local.mjs --setup-only --isolated`.
import assert from "node:assert/strict";
import { startBrowserServer } from "./fixtures/nextBrowserServer.mjs";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";
import puppeteer from "puppeteer";
import {
  assertLocalWebsiteDatabase,
  localWebsiteEnvironment,
} from "../scripts/websites-local.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const env = localWebsiteEnvironment(root, process.env, userInfo().username, {
  isolated: true,
});
assertLocalWebsiteDatabase(env);
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const workspace = await mkdtemp(path.join(tmpdir(), "ofistur-websites-pilot-"));
const app = path.join(workspace, "app");
const port = Number(process.env.OFISTUR_WEBSITES_PILOT_BROWSER_PORT || "3129");
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const base = `http://127.0.0.1:${port}`;
const marker = randomUUID();
const agencies = [];

async function createAgency(roleLabel) {
  const name = `${roleLabel} sitio ficticio ${marker.slice(0, 8)}`;
  const fixture = await db.$transaction(async (tx) => {
    const { id_agency } = await tx.agency.create({
      data: {
        name,
        legal_name: "Agencia ficticia",
        tax_id: `web-pilot-qa-${roleLabel}-${marker}`,
      },
    });
    const manager = await tx.user.create({
      data: {
        id_agency,
        role: "gerente",
        first_name: "Prueba",
        last_name: roleLabel,
        email: `${randomUUID()}@example.invalid`,
        password: "DISABLED-LOCAL-TEST",
        agency_user_id: 1,
      },
    });
    await tx.agencyBillingConfig.create({
      data: {
        id_agency,
        agency_billing_config_id: 1,
        plan_key: "medio",
        billing_users: 3,
        currency: "USD",
        start_date: new Date(),
      },
    });
    return { name, id_agency, manager };
  });
  agencies.push(fixture);
  const { id_user, id_agency, role } = fixture.manager;
  const token = await new SignJWT({ id_user, id_agency, role })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(env.JWT_SECRET));
  return {
    ...fixture,
    token,
    hostname: `${roleLabel.toLowerCase()}-${marker.slice(0, 8)}.test`,
  };
}

async function prepareApp() {
  for (const name of [
    "src",
    "public",
    "package.json",
    "tsconfig.json",
    "next-env.d.ts",
    "next.config.ts",
    "postcss.config.mjs",
    "tailwind.config.ts",
  ]) {
    await cp(path.join(root, name), path.join(app, name), { recursive: true });
  }
  await cp(
    path.join(root, "middleware.ts"),
    path.join(app, "middleware.ts"),
  ).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  await symlink(
    path.join(root, "node_modules"),
    path.join(app, "node_modules"),
  );
  const fonts = path.join(workspace, "font-mock.cjs");
  const fontUrl =
    "https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700&display=swap";
  const css = [
    [300, "Light"],
    [400, "Regular"],
    [500, "Medium"],
    [600, "SemiBold"],
    [700, "Bold"],
  ]
    .map(
      ([weight, name]) =>
        `@font-face { font-family: 'Poppins'; font-style: normal; font-weight: ${weight}; src: url(${root}/public/poppins/Poppins-${name}.ttf) format('truetype'); }`,
    )
    .join("\n");
  await writeFile(
    fonts,
    `module.exports = ${JSON.stringify({ [fontUrl]: css })};`,
  );
  return fonts;
}

function startServer(fonts, pilotAgency) {
  const runtimeEnv = { ...env };
  delete runtimeEnv.OFISTUR_WEBSITES_PILOT_AGENCY_ID;
  if (pilotAgency !== undefined)
    runtimeEnv.OFISTUR_WEBSITES_PILOT_AGENCY_ID = String(pilotAgency);
  return startBrowserServer({
    cwd: app,
    port,
    env: {
      ...runtimeEnv,
      OFISTUR_WEBSITES_DOMAIN_LOCAL_PORT: String(port),
      NEXT_FONT_GOOGLE_MOCKED_RESPONSES: fonts,
    },
  });
}

async function ready(server) {
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; ) {
    assert.equal(
      server.exitCode,
      null,
      "El servidor local terminó antes de iniciar",
    );
    const response = await fetch(`${base}/api/auth/session`, {
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    }).catch(() => null);
    if (response?.status === 401) return;
    await delay(200);
  }
  throw new Error("El servidor local no respondió");
}

function http(route, { token, method = "GET", body } = {}) {
  return fetch(base + route, {
    method,
    redirect: "manual",
    headers: {
      ...(token ? { cookie: `token=${token}` } : {}),
      ...(body ? { "content-type": "application/json", origin: base } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function domainRequest(hostname, route = "/") {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      base + route,
      {
        headers: { host: `${hostname}:${port}` },
        signal: AbortSignal.timeout(30_000),
      },
      (incoming) => {
        const chunks = [];
        incoming.on("data", (chunk) => chunks.push(chunk));
        incoming.on("error", reject);
        incoming.on("end", () =>
          resolve({
            status: incoming.statusCode,
            headers: incoming.headers,
            html: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}

async function seedPublished(agency) {
  const created = await http("/api/websites", {
    token: agency.token,
    method: "POST",
    body: {},
  });
  assert.equal(created.status, 201);
  const { website } = await created.json();
  const published = await http("/api/websites", {
    token: agency.token,
    method: "PATCH",
    body: { action: "publish", expectedVersion: website.version },
  });
  assert.equal(published.status, 200);
  const row = await db.website.findUniqueOrThrow({
    where: { id_agency: agency.id_agency },
  });
  await db.websiteDomain.create({
    data: {
      website_id: row.id_website,
      hostname: agency.hostname,
      verified_hostname: agency.hostname,
      verified_at: new Date(),
      challenge: randomUUID(),
    },
  });
  const route = `/w/${website.id}`;
  assert.equal((await http(route)).status, 200);
  const domain = await domainRequest(agency.hostname);
  assert.equal(domain.status, 200);
  assert.ok(domain.html.includes(agency.name));
  assert.match(domain.headers["cache-control"], /no-store/);
  return route;
}

async function browserPage(browser, agency) {
  const context = await browser.createBrowserContext();
  await context.setCookie({ name: "token", value: agency.token, url: base });
  const page = await context.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  await page.setRequestInterception(true);
  page.on(
    "request",
    (req) =>
      void (req.url().startsWith(`${base}/`) || req.url().startsWith("data:")
        ? req.continue()
        : req.abort()),
  );
  page.setDefaultTimeout(30_000);
  return page;
}

let server;
let browser;
let passed = false;
try {
  const [owner] =
    await db.$queryRaw`SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  assert.equal(owner?.marker, "ofistur:websites:local-only:v1");
  const [pilot, other] = await Promise.all([
    createAgency("Piloto"),
    createAgency("Otra"),
  ]);
  const fonts = await prepareApp();
  server = startServer(fonts);
  await ready(server);
  const [pilotRoute, otherRoute] = await Promise.all([
    seedPublished(pilot),
    seedPublished(other),
  ]);
  await server?.stop();
  server = startServer(fonts, pilot.id_agency);
  await ready(server);

  const [pilotClaims, otherClaims] = await Promise.all(
    [pilot, other].map(
      async ({ token }) =>
        (await (await http("/api/auth/session", { token })).json()).claims,
    ),
  );
  assert.equal(pilotClaims.can_use_websites, true);
  assert.equal(otherClaims.can_use_websites, false);
  assert.equal(pilotClaims.role, otherClaims.role);

  browser = await puppeteer.launch({
    headless: true,
    pipe: true,
    userDataDir: path.join(workspace, "chrome"),
    args: [
      "--disable-background-networking",
      "--no-first-run",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    ],
  });
  const active = await browserPage(browser, pilot);
  const blocked = await browserPage(browser, other);
  const go = (page, route) =>
    page.goto(base + route, { waitUntil: "domcontentloaded", timeout: 90_000 });
  for (const route of [
    "/websites",
    "/websites/preview",
    "/websites/packages",
    "/websites/domain",
  ]) {
    const [allow, deny] = await Promise.all([
      go(active, route),
      go(blocked, route),
    ]);
    assert.equal(allow.status(), 200, route);
    assert.equal(deny.status(), 404, route);
    assert.match(allow.headers()["cache-control"], /no-store/, route);
    assert.match(deny.headers()["cache-control"], /no-store/, route);
  }
  await go(active, "/websites/preview");
  await active.waitForFunction(
    (siteName) =>
      document.body.innerText.includes("Vista previa del borrador guardado") &&
      document.body.innerText.includes(siteName),
    {},
    pilot.name,
  );
  const checkPreview = async (label, width) => {
    await active.waitForSelector(
      `button[aria-label="${label}"][aria-pressed="true"]`,
      { visible: true },
    );
    assert.equal(
      await active.$eval("[data-website-viewport]", (el) => el.clientWidth),
      width,
    );
  };
  await checkPreview("Computadora", 1280);
  await active.click('button[aria-label="Celular"]');
  await checkPreview("Celular", 390);
  await active.click('button[aria-label="Computadora"]');
  await checkPreview("Computadora", 1280);
  await go(active, "/websites");
  const phoneButton = '[data-website-toolbar] button[aria-label="Celular"]';
  await active.waitForSelector(phoneButton, { visible: true });
  await active.click(phoneButton);
  await active.waitForFunction(
    () => document.querySelector("[data-website-canvas]")?.clientWidth === 390,
  );
  const mobileHref = await active.$eval(
    'a[aria-label="Vista previa guardada"]',
    (link) => link.getAttribute("href"),
  );
  assert.equal(mobileHref, "/websites/preview?device=mobile");
  await go(active, mobileHref);
  await checkPreview("Celular", 390);
  await active.setViewport({ width: 320, height: 700 });
  assert.equal(
    await active.$eval("[data-website-viewport]", (el) => el.clientWidth),
    320,
  );
  assert.equal(
    await active.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  await active.setViewport({ width: 1440, height: 1000 });
  await checkPreview("Celular", 390);
  await active.click('button[aria-label="Compartir vista previa"]');
  const dialogAction = async (name) => {
    const selector = `dialog[open] button::-p-text(${name})`;
    await active.waitForSelector(selector, { visible: true });
    await active.click(selector);
  };
  await dialogAction("Crear enlace");
  const linkInput = 'input[aria-label="Enlace de vista previa"]';
  await active.waitForSelector(linkInput);
  const shareUrl = await active.$eval(linkInput, (input) => input.value);
  assert.ok(shareUrl.startsWith(base + "/vista-previa#"));
  // Simulate an existing link from before encrypted copies were supported.
  const pilotWebsite = await db.website.findUniqueOrThrow({
    where: { id_agency: pilot.id_agency },
    select: { id_website: true },
  });
  await db.websitePreviewLink.update({
    where: { website_id: pilotWebsite.id_website },
    data: { token_encrypted: null },
  });
  const guest = await (await browser.createBrowserContext()).newPage();
  await guest.setViewport({ width: 390, height: 844 });
  const guestRequests = [];
  guest.on("request", (req) => {
    // Chromium can report the navigation fragment in the browser. Only the
    // path, query and referrer should be inspected for data sent over HTTP.
    const { pathname, search } = new URL(req.url());
    guestRequests.push(pathname + search, req.headers().referer ?? "");
  });
  const landing = await guest.goto(shareUrl, { waitUntil: "domcontentloaded" });
  assert.match(landing.headers()["x-robots-tag"], /noindex/);
  await guest.waitForSelector("[data-website-viewport]");
  const guestPath = new URL(guest.url()).pathname;
  assert.match(guestPath, /^\/vista-previa\/[a-f0-9-]{36}$/);
  assert.equal(
    guestRequests.some((url) => url.includes(shareUrl.split("#")[1])),
    false,
    "Link key visible in path, query or referrer",
  );
  assert.equal(
    guestRequests.some((url) => url.includes("/api/auth/")),
    false,
    "Guest triggered Ofistur authentication",
  );
  assert.equal(await guest.$("[data-website-editor]"), null);
  assert.ok(
    (await guest.evaluate(() => document.body.innerText)).includes(pilot.name),
  );
  const noKey = await http(guestPath);
  assert.equal(noKey.status, 404);
  await dialogAction("Quitar vencimiento");
  await dialogAction("Cancelar");
  await dialogAction("Quitar vencimiento");
  await dialogAction("Sí, quitar vencimiento");
  const noExpiry =
    "dialog[open] strong::-p-text(Enlace activo sin vencimiento)";
  await active.waitForSelector(noExpiry, { visible: true });
  assert.equal(await active.$eval(linkInput, (input) => input.value), shareUrl);
  await dialogAction("Cerrar");
  await active.reload({ waitUntil: "domcontentloaded" });
  await active.waitForSelector('button[aria-label="Compartir vista previa"]');
  await active.click('button[aria-label="Compartir vista previa"]');
  await active.waitForSelector(noExpiry, { visible: true });
  assert.equal(await active.$(linkInput), null);
  // Capture the actual ClipboardItem without touching the system clipboard.
  await active.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async write([item]) {
          window.testCopy = await (await item.getType("text/plain")).text();
        },
      },
    });
  });
  await dialogAction("Copiar enlace");
  await active.waitForSelector("dialog[open] button::-p-text(Copiado)");
  assert.equal(await active.evaluate(() => window.testCopy), shareUrl);
  assert.equal(await active.$(linkInput), null);
  await dialogAction("Cerrar");
  await active.click('button[aria-label="Compartir vista previa"]');
  await active.waitForSelector(noExpiry, { visible: true });
  await active.evaluate(() => {
    navigator.clipboard.write = async () => {
      throw new Error("Clipboard disabled");
    };
  });
  await dialogAction("Copiar enlace");
  await active.waitForSelector(linkInput, { visible: true });
  assert.equal(await active.$eval(linkInput, (input) => input.value), shareUrl);
  await guest.goto(shareUrl, { waitUntil: "domcontentloaded" });
  await guest.waitForSelector("[data-website-viewport]");
  assert.equal(new URL(guest.url()).pathname, guestPath);
  const { website: draft } = await (
    await http("/api/websites", { token: pilot.token })
  ).json();
  const updatedTitle = "Vista previa actualizada";
  draft.document.pages[0].elements[0].children.find(
    (element) => element.tag === "h1",
  ).text = updatedTitle;
  const saved = await http("/api/websites", {
    token: pilot.token,
    method: "PATCH",
    body: {
      action: "save",
      expectedVersion: draft.version,
      document: draft.document,
    },
  });
  assert.equal(saved.status, 200);
  const allowed = await guest.reload({ waitUntil: "domcontentloaded" });
  assert.match(allowed.headers()["cache-control"], /no-store/);
  assert.equal(allowed.headers()["referrer-policy"], "no-referrer");
  assert.equal(new URL(guest.url()).pathname, guestPath);
  assert.equal(
    await guest.$eval("h1", (heading) => heading.innerText),
    updatedTitle,
  );
  assert.ok(!(await (await http(pilotRoute)).text()).includes(updatedTitle));
  await dialogAction("Desactivar enlace");
  await dialogAction("Sí, desactivar");
  await active.waitForSelector("dialog[open] button::-p-text(Crear enlace)");
  const revoked = await guest.reload({ waitUntil: "domcontentloaded" });
  assert.equal(revoked.status(), 404);
  assert.equal(await guest.$("[data-website-viewport]"), null);
  await guest.goto(shareUrl, { waitUntil: "domcontentloaded" });
  await guest.waitForSelector("h1::-p-text(Vista previa no disponible)");
  await guest.close();
  await go(active, "/profile");
  await active.waitForSelector('a[href="/websites/packages"]', {
    visible: true,
  });
  const [blockedSession] = await Promise.all([
    blocked.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/auth/session",
    ),
    go(blocked, "/profile"),
  ]);
  assert.equal((await blockedSession.json()).claims.can_use_websites, false);
  await blocked.waitForSelector('a[href="/profile"]');
  assert.equal(await blocked.$('a[href^="/websites"]'), null);
  for (const route of [
    "/api/websites",
    "/api/websites/domain",
    "/api/websites/media",
    "/api/websites/packages",
    "/api/websites/packages/catalog",
    "/api/websites/packages/context",
  ]) {
    const response = await http(route, { token: other.token });
    assert.equal(response.status, 403, route);
    assert.equal((await response.json()).code, "website-pilot-unavailable");
    assert.match(response.headers.get("cache-control"), /no-store/);
  }

  const publicPilot = await http(pilotRoute);
  assert.equal(publicPilot.status, 200);
  assert.match(publicPilot.headers.get("cache-control"), /no-store/);
  const publicOther = await http(otherRoute);
  assert.equal(publicOther.status, 404);
  assert.match(publicOther.headers.get("cache-control"), /no-store/);
  assert.ok(!(await publicOther.text()).includes(other.name));
  const pilotDomain = await domainRequest(pilot.hostname);
  assert.equal(pilotDomain.status, 200);
  assert.match(pilotDomain.headers["cache-control"], /no-store/);
  const otherDomain = await domainRequest(other.hostname);
  assert.equal(otherDomain.status, 404);
  assert.match(otherDomain.headers["cache-control"], /no-store/);
  assert.ok(!otherDomain.html.includes(other.name));
  assert.equal(
    (await domainRequest(pilot.hostname, "/api/websites")).status,
    404,
  );
  const optimizerSource = `/api/public/websites/${pilotRoute.slice(3)}/media/${randomUUID()}`;
  const optimized = await http(
    `/_next/image?${new URLSearchParams({ url: optimizerSource, w: "640", q: "75" })}`,
  );
  assert.equal(optimized.status, 404);
  assert.match(optimized.headers.get("cache-control"), /no-store/);
  console.log(
    "Piloto: editor, vista previa, paquetes, dominio y menú solo para la agencia elegible. Los sitios ajenos publicados previamente quedan fuera de /w y de su dominio, sin caché.",
  );
  passed = true;
} finally {
  await browser?.close();
  await server?.stop();
  for (const agency of agencies) {
    const where = { id_agency: agency.id_agency };
    assert.equal(
      (await db.agency.findUniqueOrThrow({ where })).name,
      agency.name,
    );
    await db.agency.delete({ where });
  }
  await db.$disconnect();
  await rm(workspace, { recursive: true, force: true });
  if (!passed) console.error("Falló la verificación web de laboratorio.");
}
