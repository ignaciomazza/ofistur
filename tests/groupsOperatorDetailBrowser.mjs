// Run after preparing the marked lab with `node scripts/groups-local.mjs --setup-only`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";
import puppeteer from "puppeteer";
import {
  assertLocalGroupsDatabase,
  localGroupsEnvironment,
} from "../scripts/groups-local.mjs";
import { seedGroupOperatorDetail } from "./fixtures/groupOperatorDetailScenario.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const env = localGroupsEnvironment(root, process.env, userInfo().username);
assertLocalGroupsDatabase(env);
const port = Number(process.env.OFISTUR_GROUPS_OPERATOR_BROWSER_PORT || "3125");
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const base = `http://127.0.0.1:${port}`;
const workspace = await mkdtemp(
  path.join(tmpdir(), "ofistur-operator-detail-"),
);
const app = path.join(workspace, "app");
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const marker = `TEST GROUPS browser operator detail ${randomUUID()}`;

async function seed() {
  return db.$transaction(async (tx) => {
    const { id_agency: agencyId } = await tx.agency.create({
      data: {
        name: marker,
        legal_name: "TEST LOCAL ONLY",
        tax_id: marker,
        email: `${randomUUID()}@example.invalid`,
      },
    });
    const agency = { id_agency: agencyId };
    const { id_user: userId } = await tx.user.create({
      data: {
        ...agency,
        agency_user_id: 1,
        first_name: "QA",
        last_name: "Operadores",
        email: `${randomUUID()}@example.invalid`,
        password: "NOT-A-LOGIN-CREDENTIAL",
        role: "gerente",
      },
    });
    await tx.agencyBillingConfig.create({
      data: {
        ...agency,
        agency_billing_config_id: 1,
        plan_key: "medio",
        billing_users: 3,
        currency: "USD",
        start_date: new Date(),
      },
    });
    const analyst = await tx.user.create({
      data: {
        ...agency,
        agency_user_id: 2,
        first_name: "QA",
        last_name: "Analista",
        email: `${randomUUID()}@example.invalid`,
        password: "NOT-A-LOGIN-CREDENTIAL",
        role: "vendedor",
      },
    });
    await tx.financeConfig.create({
      data: {
        ...agency,
        agency_finance_config_id: 1,
        default_currency_code: "USD",
        section_access_rules: [
          { id_user: analyst.id_user, sections: ["operators_insights"] },
        ],
      },
    });
    const { id_travel_group: groupId } = await tx.travelGroup.create({
      data: {
        ...agency,
        id_user: userId,
        agency_travel_group_id: 1,
        name: "Principal grupal QA",
        type: "AGENCIA",
        status: "PUBLICADA",
        currency: "USD",
      },
    });
    return {
      agencyId,
      userId,
      analyst,
      groupId,
      ...(await seedGroupOperatorDetail(tx, { agencyId, userId, groupId })),
    };
  });
}

async function startServer() {
  for (const entry of [
    "src",
    "public",
    "package.json",
    "tsconfig.json",
    "next-env.d.ts",
    "next.config.ts",
    "postcss.config.mjs",
    "tailwind.config.ts",
  ]) {
    await cp(path.join(root, entry), path.join(app, entry), {
      recursive: true,
    });
  }
  await symlink(
    path.join(root, "node_modules"),
    path.join(app, "node_modules"),
  );
  const fonts = path.join(workspace, "fonts.cjs");
  const googleUrl =
    "https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700&display=swap";
  const css = [
    [300, "Light"],
    [400, "Regular"],
    [500, "Medium"],
    [600, "SemiBold"],
    [700, "Bold"],
  ]
    .map(
      ([weight, filename]) =>
        `@font-face { font-family: 'Poppins'; font-style: normal; font-weight: ${weight}; src: url(${root}/public/poppins/Poppins-${filename}.ttf) format('truetype'); }`,
    )
    .join("\n");
  await writeFile(
    fonts,
    `module.exports = ${JSON.stringify({ [googleUrl]: css })};`,
  );
  const loopback = path.join(root, "tests/fixtures/groupRetryLoopbackOnly.cjs");
  return spawn(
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
      cwd: app,
      env: {
        ...env,
        NEXT_FONT_GOOGLE_MOCKED_RESPONSES: fonts,
        NODE_OPTIONS: `--require=${loopback}`,
      },
      stdio: "inherit",
    },
  );
}

async function ready(server) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    assert.equal(server.exitCode, null, "Next salió antes de inicializarse");
    const response = await fetch(`${base}/api/auth/session`, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (response && response.status < 500) return;
    await delay(250);
  }
  throw new Error("El servidor local no se inicializó");
}

async function selectByLabel(page, label, value) {
  const handle = await page.waitForFunction(
    (text, option) =>
      Array.from(document.querySelectorAll("label"))
        .filter((element) => element.textContent.trim().startsWith(text))
        .map((element) => element.querySelector("select:not(:disabled)"))
        .find(
          (select) =>
            select &&
            Array.from(select.options).some(({ value }) => value === option),
        ),
    {},
    label,
    String(value),
  );
  const select = handle.asElement();
  assert.deepEqual(await select.select(String(value)), [String(value)], label);
  await handle.dispose();
}

async function tableRow(page, table, label, expected) {
  const selector = `[role="region"][aria-label="${table}"] tbody tr`;
  await page.waitForFunction(
    (query, search, values) => {
      const row = Array.from(document.querySelectorAll(query)).find(
        (item) =>
          item.cells[0]?.innerText.includes(search) &&
          item.getClientRects().length,
      );
      return row && values.every((value) => row.innerText.includes(value));
    },
    {},
    selector,
    label,
    expected,
  );
  return page.$eval(
    selector.split(" tbody")[0],
    (element, search) => {
      const row = Array.from(element.querySelectorAll("tbody tr")).find(
        (item) => item.cells[0]?.innerText.includes(search),
      );
      return Array.from(row.cells, (cell) => cell.innerText);
    },
    label,
  );
}

function detailResponse(page, groupId, matchesQuery) {
  return page.waitForResponse((response) => {
    const { pathname, searchParams } = new URL(response.url());
    return (
      pathname === `/api/groups/${groupId}/finance/operator-detail` &&
      matchesQuery(searchParams)
    );
  });
}

let fixture;
let server;
let browser;
let page;
try {
  const [owner] =
    await db.$queryRaw`SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  assert.equal(owner?.marker, "ofistur:groups:local-only:v1");
  fixture = await seed();
  server = await startServer();
  console.log("Artefactos QA operadores:", workspace);
  await ready(server);

  const {
    agencyId,
    userId,
    groupId,
    operatorId,
    otherOperatorId,
    north,
    south,
  } = fixture;
  const token = await new SignJWT({
    id_user: userId,
    id_agency: agencyId,
    role: "gerente",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(env.JWT_SECRET));
  const groupPath = `/groups/${groupId}`;
  const financePath = `/api${groupPath}/finance`;
  async function write(route, method, body, status) {
    const response = await fetch(`${base}${financePath}${route}`, {
      method,
      redirect: "error",
      headers: { cookie: `token=${token}`, "content-type": "application/json" },
      body: body == null ? undefined : JSON.stringify(body),
    });
    const raw = await response.text();
    assert.equal(response.status, status, raw);
    return raw ? JSON.parse(raw) : null;
  }
  const usd = await write(
    "/operator-payments",
    "POST",
    fixture.usdPayment,
    201,
  );
  await write("/operator-payments", "POST", fixture.arsPayment, 201);
  await write("/operator-payments", "POST", fixture.unassignedPayment, 201);
  await write("/operator-dues", "POST", fixture.dueFromForm, 201);

  browser = await puppeteer.launch({
    ...(process.env.OFISTUR_GROUPS_CHROME
      ? { executablePath: process.env.OFISTUR_GROUPS_CHROME }
      : {}),
    headless: true,
    pipe: true,
    args: [
      "--disable-background-networking",
      "--no-first-run",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    ],
  });
  const context = await browser.createBrowserContext();
  await context.setCookie({ name: "token", value: token, url: base });
  page = await context.newPage();
  page.on("pageerror", (error) => console.error("Chrome:", error.message));
  await page.emulateTimezone("America/Argentina/Buenos_Aires");
  await page.setViewport({ width: 1440, height: 1050 });
  await page.setRequestInterception(true);
  page.on(
    "request",
    (request) =>
      void (request.url().startsWith(`${base}/`) ||
      request.url().startsWith("data:")
        ? request.continue()
        : request.abort()),
  );
  page.setDefaultTimeout(35_000);
  const go = (route) =>
    page.goto(base + route, { waitUntil: "domcontentloaded", timeout: 90_000 });

  await go(groupPath);
  const paymentsTab = await page.waitForFunction(() =>
    Array.from(document.querySelectorAll("nav button")).find(
      (button) =>
        button.innerText.trim() === "Pagos a operadores" && button.getClientRects().length,
    ),
  );
  const [groupRequest] = await Promise.all([
    detailResponse(page, groupId, (query) => !query.has("context")),
    paymentsTab.asElement().click(),
  ]);
  assert.equal(groupRequest.status(), 200);
  await selectByLabel(page, "Ámbito del detalle", "");
  await selectByLabel(page, "Operador de la grupal", operatorId);
  const hotel = await tableRow(page, "Servicios y costos", "Hotel Norte QA", [
    "Salida Norte QA",
    "99,99 USD",
    "300,00 USD",
    "90,00 USD",
    "210,00 USD",
  ]);
  assert.equal(hotel[2], "3");
  await tableRow(page, "Servicios y costos", "Excursión sin movimientos QA", [
    "50,00 USD",
    "Sin imputaciones",
  ]);
  await tableRow(page, "Servicios y costos", "Servicio sin costo QA", [
    "Sin dato",
  ]);
  await tableRow(page, "Pagos al operador", "Pago ARS QA", [
    "40.000,00 ARS",
    "30.000,00 ARS",
    "30,00 USD",
    "9.000,00 ARS",
  ]);
  await tableRow(
    page,
    "Pagos al operador",
    "Pago histórico con referencia QA",
    ["Sin imputación registrada", "27,00 USD"],
  );
  await tableRow(page, "Pagos al operador", "Pago sin imputación QA", [
    "19,00 USD",
  ]);
  await tableRow(page, "Vencimientos programados", "Hotel vencido QA", [
    "Vencido",
    "45,00 USD",
  ]);
  await tableRow(page, "Vencimientos programados", "Hotel próximo QA", [
    "Pendiente",
    "100,00 USD",
  ]);
  await tableRow(page, "Vencimientos programados", "Hotel pagado QA", [
    "Pagado",
    "80,00 USD",
  ]);
  const legacyPaid = await tableRow(
    page,
    "Vencimientos programados",
    "Hotel liquidado histórico QA",
    ["Pagado", "81,00 USD"],
  );
  assert.doesNotMatch(legacyPaid[4], /vencido/i);
  const legacyDueCard = await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll("#panel-finanzas p")).find(
        (line) => line.textContent.trim() === "Hotel liquidado histórico QA",
      )?.parentElement.parentElement,
  );
  const legacyCardStatus = await legacyDueCard.evaluate((card) => ({
    heading: card.querySelector("header")?.innerText,
    selected: card.querySelector("footer select")?.value,
  }));
  await legacyDueCard.dispose();
  assert.equal(legacyCardStatus.selected, "PAGADA");
  assert.match(legacyCardStatus.heading, /\bPagad[oa]\b/);
  assert.doesNotMatch(legacyCardStatus.heading, /vencido/i);
  const partialDue = await tableRow(
    page,
    "Vencimientos programados",
    "Estado parcial histórico QA",
    ["70,00 USD"],
  );
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll("p")).some(
      ({ innerText }) =>
        innerText.includes("Próximo vencimiento") &&
        innerText.includes("Vencimiento sin servicio QA") &&
        innerText.includes("31,00 USD programado"),
    ),
  );
  await selectByLabel(page, "Mostrar", "open");
  await tableRow(page, "Vencimientos programados", "Hotel vencido QA", [
    "Vencido",
  ]);
  const filteredDues = await page.$eval(
    '[aria-label="Vencimientos programados"] table',
    (table) => table.innerText,
  );
  assert.doesNotMatch(
    filteredDues,
    /Hotel pagado QA|Hotel liquidado histórico QA|Hotel anulado QA/,
  );
  console.log(
    "QA operadores: PAGADO histórico figura como pagado en gestión y queda fuera de los pendientes.",
  );
  await selectByLabel(page, "Mostrar", "all");
  await tableRow(
    page,
    "Vencimientos programados",
    "Vencimiento Sur desde formulario QA",
    ["Salida Sur QA", "9.000,00 ARS"],
  );
  await selectByLabel(page, "Operador de la grupal", otherOperatorId);
  await tableRow(page, "Servicios y costos", "Hotel Beta QA", ["110,00 USD"]);
  await selectByLabel(page, "Operador de la grupal", operatorId);
  const departure = await page.waitForFunction(
    (id) =>
      Array.from(document.querySelectorAll("nav select")).find((select) =>
        Array.from(select.options).some(
          (option) => option.value === String(id),
        ),
      ),
    {},
    south,
  );
  await departure.asElement().select(String(south));
  const [scopeResponse] = await Promise.all([
    detailResponse(
      page,
      groupId,
      (query) => query.get("scope") === `departure:${south}`,
    ),
    selectByLabel(page, "Ámbito del detalle", `departure:${south}`),
  ]);
  assert.equal(scopeResponse.status(), 200);
  await tableRow(page, "Servicios y costos", "Traslado Sur QA", [
    "36.000,00 ARS",
  ]);
  assert.ok(
    !(
      await page.$eval(
        '[aria-label="Servicios y costos"]',
        (element) => element.innerText,
      )
    ).includes("Hotel Norte QA"),
  );
  await departure.asElement().select(String(north));
  await selectByLabel(page, "Ámbito del detalle", `departure:${north}`);
  await tableRow(page, "Servicios y costos", "Hotel Norte QA", ["210,00 USD"]);
  await page.screenshot({
    path: path.join(workspace, "grupal.png"),
    fullPage: true,
  });
  const hotelRecord = fixture.inventory.hotel.id_travel_group_inventory;
  const inventoryLink = await page.waitForSelector(
    `[aria-label="Servicios y costos"] a[href*="inventoryId=${hotelRecord}"]`,
    { visible: true },
  );
  await inventoryLink.click();
  await page.waitForFunction(
    (id) => document.activeElement?.id === `group-inventory-${id}`,
    {},
    hotelRecord,
  );
  console.log(
    "QA operadores: grupal, monedas, ámbitos y enlace a inventario verificados.",
  );

  await go("/operators/insights");
  await selectByLabel(page, "Origen", "groups");
  async function setMonth(value) {
    await page.waitForSelector('input[type="month"]', { visible: true });
    await page.$eval(
      'input[type="month"]',
      (input, nextValue) => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set.call(input, nextValue);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
      value,
    );
  }
  await setMonth(fixture.day(100).toISOString().slice(0, 7));
  await page.waitForFunction(() =>
    document.body.innerText.includes(
      "No hay servicios ni movimientos grupales para este operador en el período.",
    ),
  );
  await setMonth(fixture.day(-8).toISOString().slice(0, 7));
  // The list exposes one detail trigger per actual group.
  const [panelResponse] = await Promise.all([
    detailResponse(
      page,
      groupId,
      (query) => query.get("context") === "operators_insights",
    ),
    page
      .locator(
        'button[aria-label="Ver detalle por operador de Principal grupal QA"]',
      )
      .click(),
  ]);
  assert.equal(panelResponse.status(), 200);
  const panelQuery = new URL(panelResponse.url()).searchParams;
  assert.equal(Number(panelQuery.get("operatorId")), operatorId);
  assert.equal(panelQuery.get("dateMode"), "creation");
  assert.doesNotMatch(
    await page.evaluate(() => document.body.innerText),
    /Seleccion[aá] un operador para ver (?:sus métricas|sus metricas|su actividad)/i,
  );
  await tableRow(page, "Servicios y costos", "Hotel Norte QA", [
    "90,00 USD",
    "210,00 USD",
  ]);
  await tableRow(page, "Totales por moneda", "ARS", [
    "36.000,00 ARS",
    "40.000,00 ARS",
  ]);
  const pendingLink = await page.waitForSelector(
    `a[href*="dueId=${fixture.dues.upcoming.id_travel_group_operator_due}"]`,
    { visible: true },
  );
  const trace = new URL(await pendingLink.evaluate((link) => link.href));
  assert.equal(trace.pathname, groupPath);
  assert.equal(Number(trace.searchParams.get("operatorId")), operatorId);
  assert.equal(trace.searchParams.get("view"), "dues");
  await page.screenshot({
    path: path.join(workspace, "panel-operadores.png"),
    fullPage: true,
  });
  await pendingLink.click();
  await page.waitForFunction(
    (pathname) => location.pathname === pathname,
    {},
    groupPath,
  );
  await tableRow(page, "Vencimientos programados", "Hotel próximo QA", [
    "100,00 USD",
  ]);
  await page.waitForFunction(
    () =>
      document.activeElement?.matches("tr[tabindex='-1']") &&
      document.activeElement.textContent.includes("Hotel próximo QA"),
  );
  console.log(
    "QA operadores: panel, filtro de fecha y enlace al vencimiento verificados.",
  );

  await write(
    `/operator-payments/${usd.id_investment}`,
    "PATCH",
    {
      allocations: fixture.allocation(75, 75, "USD"),
    },
    200,
  );
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await tableRow(page, "Servicios y costos", "Hotel Norte QA", [
    "105,00 USD",
    "195,00 USD",
  ]);
  await write(`/operator-payments/${usd.id_investment}`, "DELETE", null, 204);
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await tableRow(page, "Servicios y costos", "Hotel Norte QA", [
    "30,00 USD",
    "270,00 USD",
  ]);
  const dueStatusControl = await page.waitForFunction(() =>
    Array.from(document.querySelectorAll("#panel-finanzas p"))
      .find((line) => line.textContent.trim() === "Hotel próximo QA")
      ?.parentElement.parentElement.querySelector("footer select"),
  );
  const [cancelResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `${financePath}/operator-dues/${fixture.dues.upcoming.id_travel_group_operator_due}` &&
        response.request().method() === "PUT",
    ),
    dueStatusControl.asElement().select("CANCELADA"),
  ]);
  assert.equal(cancelResponse.status(), 200);
  await tableRow(page, "Vencimientos programados", "Hotel próximo QA", [
    "Cancelado",
  ]);
  await go("/operators/insights");
  await selectByLabel(page, "Origen", "groups");
  await setMonth(fixture.day(-8).toISOString().slice(0, 7));
  await page
    .locator(
      'button[aria-label="Ver detalle por operador de Principal grupal QA"]',
    )
    .click();
  await tableRow(page, "Servicios y costos", "Hotel Norte QA", [
    "30,00 USD",
    "270,00 USD",
  ]);
  await tableRow(page, "Vencimientos programados", "Hotel próximo QA", [
    "Cancelado",
  ]);
  assert.match(partialDue[4], /parcial/i);
  console.log(
    "QA operadores: estado parcial, edición y anulación verificados.",
  );

  const analystToken = await new SignJWT({
    id_user: fixture.analyst.id_user,
    id_agency: agencyId,
    role: fixture.analyst.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(env.JWT_SECRET));
  await context.setCookie({ name: "token", value: analystToken, url: base });
  await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
  await selectByLabel(page, "Origen", "groups");
  await setMonth(fixture.day(-8).toISOString().slice(0, 7));
  const [analystPermissions] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `${financePath}/permissions`,
    ),
    page
      .locator(
        'button[aria-label="Ver detalle por operador de Principal grupal QA"]',
      )
      .click(),
  ]);
  assert.equal(analystPermissions.status(), 200);
  assert.equal((await analystPermissions.json()).operatorPayments, false);
  await tableRow(page, "Servicios y costos", "Hotel Norte QA", ["270,00 USD"]);
  await tableRow(page, "Vencimientos programados", "Hotel próximo QA", [
    "Cancelado",
  ]);
  assert.equal(await page.$('a[href*="section=payments"]'), null);
  await go(trace.pathname + trace.search);
  await page.waitForFunction(
    (pathname) => location.pathname === pathname,
    {},
    groupPath,
  );
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll("nav button")).some(
      (button) =>
        button.textContent.trim() === "Pasajeros y servicios" &&
        button.getAttribute("aria-pressed") === "true" &&
        button.getClientRects().length,
    ),
  );
  assert.equal(await page.$("#panel-finanzas"), null);
  console.log(
    "QA operadores: el rol sólo-Panel ve el vencimiento sin un enlace a Pagos y la URL directa respeta el permiso.",
  );
} catch (error) {
  if (page) {
    await page
      .screenshot({ path: path.join(workspace, "failure.png"), fullPage: true })
      .catch(() => {});
    console.error(
      (
        await page.evaluate(() => document.body.innerText).catch(() => "")
      ).slice(-4400),
    );
  }
  throw error;
} finally {
  await browser?.close();
  if (server?.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
  if (fixture) {
    const where = { id_agency: fixture.agencyId };
    await db.$transaction(async (tx) => {
      assert.equal((await tx.agency.findUniqueOrThrow({ where })).name, marker);
      await tx.creditEntry.deleteMany({ where });
      await tx.travelGroupOperatorPayment.deleteMany({ where });
      await tx.travelGroupOperatorDue.deleteMany({ where });
      await tx.travelGroup.deleteMany({ where });
      await tx.agency.delete({ where });
    });
  }
  await db.$disconnect();
  await rm(app, { recursive: true, force: true });
}
