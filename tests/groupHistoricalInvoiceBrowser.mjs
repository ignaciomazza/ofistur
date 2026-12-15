// Use the local Grupales lab prepared by scripts/groups-local.mjs --setup-only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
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

const root = fileURLToPath(new URL("../", import.meta.url));
const env = localGroupsEnvironment(root, process.env, userInfo().username);
assertLocalGroupsDatabase(env);
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const workspace = await mkdtemp(
  path.join(tmpdir(), "ofistur-historical-invoices-"),
);
const pdfTrace = path.join(workspace, "pdf-requests.jsonl");
const port = Number(process.env.OFISTUR_HISTORICAL_INVOICE_PORT || "3126");
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const base = `http://127.0.0.1:${port}`;
const marker = `QA comprobantes históricos ${randomUUID()}`;
const issueDay = "2026-10-18";
const centAmount = 141.25;
const recipient = "Ana María Prueba QA";

async function seedAgency(tx, name) {
  const { id_agency } = await tx.agency.create({
    data: {
      name,
      legal_name: "QA LOCAL",
      tax_id: name,
      email: `${randomUUID()}@example.invalid`,
    },
  });
  const createUser = (role, agency_user_id) =>
    tx.user.create({
      data: {
        id_agency,
        agency_user_id,
        role,
        first_name: "QA",
        last_name: "Histórico",
        email: `${randomUUID()}@example.invalid`,
        password: "NOT-A-LOGIN-CREDENTIAL",
      },
    });
  const manager = await createUser("gerente", 1);
  const seller = await createUser("vendedor", 2);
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
  const client = await tx.client.create({
    data: {
      id_agency,
      id_user: manager.id_user,
      agency_client_id: 1,
      first_name: "Ana María",
      last_name: "Prueba QA",
      phone: "",
      dni_number: "99999901",
      nationality: "Argentina",
      gender: "X",
    },
  });
  const booking = await tx.booking.create({
    data: {
      id_agency,
      id_user: manager.id_user,
      agency_booking_id: 1,
      titular_id: client.id_client,
      clientStatus: "Pendiente",
      operatorStatus: "Pendiente",
      status: "Abierta",
      details: "Reserva QA histórica",
      invoice_type: "B",
      pax_count: 1,
      departure_date: new Date("2026-10-20T12:00:00Z"),
      return_date: new Date("2026-10-21T12:00:00Z"),
    },
  });
  return { id_agency, manager, seller, client, booking };
}

function fiscal(tx, agency, number, data = {}) {
  const {
    currency = "PES",
    day = issueDay,
    total_amount = centAmount,
    cae = "00000000000042",
    travel_group_id,
    bookings = true,
    name = recipient,
    textDate = false,
    bookingId = agency.booking.id_booking,
    result = "A",
  } = data;
  const compactDate = day.replaceAll("-", "");
  return tx.invoice.create({
    data: {
      id_agency: agency.id_agency,
      agency_invoice_id: number,
      invoice_number: String(number),
      pto_vta: 1,
      cbte_tipo: 6,
      client_id: agency.client.id_client,
      recipient: name,
      bookingId_booking: bookings ? bookingId : null,
      travel_group_id,
      issue_date: new Date(`${day}T12:00:00Z`),
      total_amount,
      currency,
      status: "Autorizada",
      type: "B",
      payloadAfip: {
        voucherData: {
          CbteFch: textDate ? compactDate : Number(compactDate),
          CbteDesde: number,
          CbteHasta: number,
          PtoVta: 1,
          CbteTipo: 6,
          DocTipo: 96,
          DocNro: 99999901,
          ImpTotal: total_amount,
          ImpNeto: total_amount,
          ImpIVA: 0,
          Iva: [],
          MonId: currency,
          MonCotiz: 1,
          CAE: cae,
          CAEFchVto: 20261028,
          Resultado: result,
        },
      },
    },
  });
}

async function seed() {
  return db.$transaction(async (tx) => {
    const own = await seedAgency(tx, marker);
    const foreign = await seedAgency(tx, `${marker} otra agencia`);
    const { id_travel_group } = await tx.travelGroup.create({
      data: {
        id_agency: own.id_agency,
        id_user: own.manager.id_user,
        agency_travel_group_id: 1,
        name: "Grupal QA histórico",
        type: "AGENCIA",
        status: "ACTIVO",
        currency: "ARS",
      },
    });
    const otherGroup = await tx.travelGroup.create({
      data: {
        id_agency: own.id_agency,
        id_user: own.manager.id_user,
        agency_travel_group_id: 2,
        name: "Grupal QA de origen fiscal",
        type: "AGENCIA",
        status: "ACTIVO",
        currency: "ARS",
      },
    });
    const { id_travel_group_passenger } = await tx.travelGroupPassenger.create({
      data: {
        id_agency: own.id_agency,
        travel_group_id: id_travel_group,
        client_id: own.client.id_client,
        agency_travel_group_passenger_id: 1,
        status: "CONFIRMADO",
      },
    });
    await tx.travelGroupInvoice.createMany({
      data: [
        ["INTERNO-ENCONTRADO", centAmount],
        ["INTERNO-AUSENTE", 700.5],
        ["INTERNO-AMBIGUO", 200.75],
        ["INTERNO-SIN-ORIGEN", 91.25],
      ].map(([invoice_number, total_amount], index) => ({
        id_agency: own.id_agency,
        travel_group_id: id_travel_group,
        travel_group_passenger_id: id_travel_group_passenger,
        client_id: own.client.id_client,
        agency_travel_group_invoice_id: index + 1,
        invoice_number,
        total_amount,
        currency: "ARS",
        status: "Autorizada",
        type: "B",
        recipient,
        issue_date: new Date(`${issueDay}T12:00:00Z`),
      })),
    });
    await fiscal(tx, own, 7001);
    await fiscal(tx, own, 7002, { total_amount: 200.75 });
    await fiscal(tx, own, 7003, {
      total_amount: 200.75,
      bookings: false,
      travel_group_id: otherGroup.id_travel_group,
    });
    await fiscal(tx, own, 7004, { cae: "" });
    await fiscal(tx, own, 7005, { day: "2026-10-19" });
    await fiscal(tx, own, 7006, { currency: "DOL" });
    await fiscal(tx, own, 7007, { name: "Otro receptor QA" });
    await fiscal(tx, own, 7008, {
      total_amount: 91.25,
      bookings: false,
      textDate: true,
    });
    const crossedInvoice = await fiscal(tx, own, 7009, {
      bookingId: foreign.booking.id_booking,
    });
    await fiscal(tx, own, 7010, { result: "R" });
    const otherInvoice = await fiscal(tx, foreign, 7901);
    return {
      own,
      foreign,
      groupId: id_travel_group,
      otherGroup,
      crossedInvoice,
      otherInvoice,
    };
  });
}

async function startServer() {
  const app = path.join(workspace, "app");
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
      ([weight, name]) =>
        `@font-face { font-family: 'Poppins'; font-style: normal; font-weight: ${weight}; src: url(${root}/public/poppins/Poppins-${name}.ttf) format('truetype'); }`,
    )
    .join("\n");
  await writeFile(
    fonts,
    `module.exports = ${JSON.stringify({ [googleUrl]: css })};`,
  );
  // Attachment downloads open a new target, so record requests at the server.
  const traceModule = path.join(workspace, "trace-pdf.cjs");
  await writeFile(pdfTrace, "");
  await writeFile(
    traceModule,
    String.raw`
const { subscribe } = require("node:diagnostics_channel");
const { appendFileSync } = require("node:fs");
subscribe("http.server.request.start", ({ request }) => {
  const { pathname } = new URL(request.url, "http://127.0.0.1");
  if (/^\/api\/invoices\/[^/]+\/pdf$/.test(pathname)) {
    appendFileSync(${JSON.stringify(pdfTrace)}, JSON.stringify({ pathname, method: request.method }) + "\n");
  }
});
`,
  );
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
        NODE_OPTIONS: [
          path.join(root, "tests/fixtures/groupRetryLoopbackOnly.cjs"),
          traceModule,
        ]
          .map((module) => `--require=${JSON.stringify(module)}`)
          .join(" "),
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

async function tokenFor(user) {
  return new SignJWT({
    id_user: user.id_user,
    id_agency: user.id_agency,
    role: user.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(env.JWT_SECRET));
}

async function state(fixture) {
  const where = {
    id_agency: { in: [fixture.own.id_agency, fixture.foreign.id_agency] },
  };
  return Promise.all([
    db.invoice.findMany({ where, orderBy: { id_invoice: "asc" } }),
    db.travelGroupInvoice.findMany({
      where,
      orderBy: { id_travel_group_invoice: "asc" },
    }),
    db.invoiceIssuanceAttempt.count({ where }),
    db.creditNoteIssuanceAttempt.count({ where }),
  ]);
}

async function exactText(page, selector, text) {
  const handle = await page.waitForFunction(
    (query, label) =>
      Array.from(document.querySelectorAll(query)).find(
        (element) =>
          element.textContent.trim() === label &&
          element.getClientRects().length,
      ),
    {},
    selector,
    text,
  );
  return handle.asElement();
}

async function preparePage(page, outgoingFiscalWrites) {
  page.setDefaultTimeout(25_000);
  await page.setViewport({ width: 1440, height: 1000 });
  await page.emulateTimezone("America/Argentina/Buenos_Aires");
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== base && url.protocol !== "data:")
      return void request.abort();
    if (
      request.method() !== "GET" &&
      /\/api\/(?:invoices|credit-notes|groups\/[^/]+\/finance\/(?:invoices|credit-notes))\b/.test(
        url.pathname,
      )
    ) {
      outgoingFiscalWrites.push(`${request.method()} ${url.pathname}`);
      return void request.abort();
    }
    return void request.continue();
  });
  return page;
}

let fixture;
let server;
let browser;
let page;
let passed = false;
try {
  const [owner] =
    await db.$queryRaw`SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  assert.equal(owner?.marker, "ofistur:groups:local-only:v1");
  fixture = await seed();
  const before = await state(fixture);
  server = await startServer();
  await ready(server);
  const [token, sellerToken, foreignToken] = await Promise.all([
    tokenFor(fixture.own.manager),
    tokenFor(fixture.own.seller),
    tokenFor(fixture.foreign.manager),
  ]);
  const fiscalWrites = [];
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
  const downloadPath = path.join(workspace, "downloads");
  await mkdir(downloadPath);
  const context = await browser.createBrowserContext({
    downloadBehavior: { policy: "allow", downloadPath },
  });
  await context.setCookie({ name: "token", value: token, url: base });
  page = await preparePage(await context.newPage(), fiscalWrites);

  const groupPath = `/groups/${fixture.groupId}`;
  const groupInvoices = `/api${groupPath}/finance/invoices`;
  const openPage = (page, route) =>
    page.goto(base + route, {
      waitUntil: "domcontentloaded",
      timeout: 90_000,
    });
  const get = (route, token) =>
    fetch(base + route, {
      redirect: "error",
      headers: token ? { cookie: `token=${token}` } : {},
    });
  const [list] = await Promise.all([
    get(groupInvoices, token),
    openPage(page, groupPath),
  ]);
  assert.equal(list.status, 200);
  assert.equal(
    (await list.json()).invoices.filter((row) => row.is_internal).length,
    4,
  );
  await (await exactText(page, "button", "Facturación")).click();
  await (
    await exactText(
      page,
      "#panel-facturacion summary",
      "Registros internos históricos (4)",
    )
  ).click();

  async function searchLink(label) {
    const handle = await page.waitForFunction(
      (name) =>
        Array.from(document.querySelectorAll("#panel-facturacion details li"))
          .find((row) => row.textContent.includes(name))
          ?.querySelector('a[href^="/invoices?"]'),
      {},
      label,
    );
    return handle.asElement();
  }

  const groupRows = await page.$$eval("#panel-facturacion details li", (rows) =>
    rows.map((row) => ({
      text: row.textContent,
      pdfLinks: row.querySelectorAll('a[href$="/pdf"]').length,
    })),
  );
  assert.equal(groupRows.length, 4);
  assert.ok(groupRows.every(({ pdfLinks }) => pdfLinks === 0));
  assert.ok(groupRows.every(({ text }) => text.includes(recipient)));
  assert.equal(
    await page.$('#panel-facturacion a[href^="/api/invoices/"]'),
    null,
  );
  const link = await searchLink("INTERNO-ENCONTRADO");
  const linkInfo = await link.evaluate((element) => ({
    href: element.href,
    target: element.target,
  }));
  const historicalUrl = new URL(linkInfo.href);
  assert.equal(historicalUrl.pathname, "/invoices");
  assert.equal(historicalUrl.searchParams.get("buscar"), "historico");
  assert.equal(historicalUrl.searchParams.get("from"), issueDay);
  assert.equal(historicalUrl.searchParams.get("to"), issueDay);
  assert.equal(historicalUrl.searchParams.get("currency"), "ARS");
  assert.equal(Number(historicalUrl.searchParams.get("amount")), centAmount);
  assert.ok(!decodeURIComponent(historicalUrl.href).includes("Ana"));
  const emptyUrl = await (
    await searchLink("INTERNO-AUSENTE")
  ).evaluate((element) => element.href);
  const ambiguousUrl = await (
    await searchLink("INTERNO-AMBIGUO")
  ).evaluate((element) => element.href);
  const unlinkedUrl = await (
    await searchLink("INTERNO-SIN-ORIGEN")
  ).evaluate((element) => element.href);

  const lookup =
    linkInfo.target === "_blank"
      ? context
          .waitForTarget((target) =>
            target.url().startsWith(`${base}/invoices?`),
          )
          .then((target) => target.page())
      : Promise.resolve(page);
  await link.click();
  page = await lookup;
  if (linkInfo.target === "_blank") await preparePage(page, fiscalWrites);
  await page.waitForFunction(() => location.pathname === "/invoices");

  async function runSearch() {
    const button = await exactText(page, "main button, button", "Buscar");
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/invoices",
      ),
      button.click(),
    ]);
    assert.equal(response.status(), 200);
    return new URL(response.url());
  }

  async function filterRecipient(value) {
    await page.waitForFunction(
      (prefill) =>
        document.querySelector('input[type="search"]')?.value === prefill,
      {},
      recipient,
    );
    await page.locator('input[type="search"]').fill(value);
  }

  async function fiscalRows(expected) {
    await page.waitForFunction(
      (numbers) => {
        const rows = Array.from(
          document.querySelectorAll(
            'tbody tr:has(a[href^="/api/invoices/"][href$="/pdf"])',
          ),
        );
        return (
          JSON.stringify(
            rows
              .map((row) => row.cells[0].textContent.trim().match(/\d+$/)?.[0])
              .sort(),
          ) === JSON.stringify(numbers)
        );
      },
      {},
      expected.map(String).sort(),
    );
  }

  await filterRecipient("ana maria prueba qa");
  const requestedUrl = await runSearch();
  assert.equal(requestedUrl.searchParams.get("origin"), "all");
  assert.equal(requestedUrl.searchParams.get("fiscal"), "1");
  assert.equal(requestedUrl.searchParams.get("from"), issueDay);
  assert.equal(requestedUrl.searchParams.get("to"), issueDay);
  const { invoices: candidates } = await (
    await get(requestedUrl.pathname + requestedUrl.search, token)
  ).json();
  assert.deepEqual(
    candidates.map(({ invoice_number }) => Number(invoice_number)).sort(),
    [7001, 7002, 7003, 7006, 7007, 7008],
  );
  assert.ok(candidates.every((row) => row.id_agency === fixture.own.id_agency));
  await fiscalRows([7001]);
  const pdfSelector = 'tbody a[href^="/api/invoices/"][href$="/pdf"]';
  const pdfPath = await page.$eval(pdfSelector, (element) =>
    element.getAttribute("href"),
  );
  const matchPdfRequests = async () =>
    (await readFile(pdfTrace, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter(({ pathname }) => pathname === pdfPath);
  await page.hover(pdfSelector);
  // Give a hover-triggered prefetch time to reach the local server.
  await delay(750);
  assert.deepEqual(
    await matchPdfRequests(),
    [],
    "El PDF se pidió antes del clic",
  );
  await page.click(pdfSelector);
  let downloaded;
  for (const expires = Date.now() + 10_000; Date.now() < expires; ) {
    downloaded = await readFile(
      path.join(downloadPath, "factura_7001.pdf"),
    ).catch(() => undefined);
    if (downloaded) break;
    await delay(100);
  }
  assert.equal(downloaded?.subarray(0, 5).toString(), "%PDF-");
  assert.ok(downloaded?.length > 5000);
  await delay(500);
  assert.deepEqual(
    await matchPdfRequests(),
    [{ pathname: pdfPath, method: "GET" }],
    "La descarga debe generar una sola solicitud GET al PDF",
  );
  console.log(
    "Coincidencia única: receptor sin acentos, fecha, ARS/PES e importe decimal. Chrome solicitó el PDF fiscal 7001 una sola vez al descargarlo.",
  );

  await page.goto(emptyUrl, { waitUntil: "domcontentloaded" });
  await filterRecipient(recipient);
  await runSearch();
  await page.waitForFunction(() =>
    /no (?:encontramos|se encontraron|hay).*(?:coincidencia|comprobante|factura)/i.test(
      document.querySelector('[role="status"]')?.textContent,
    ),
  );
  await fiscalRows([]);
  console.log(
    "Sin coincidencias: la búsqueda informa el estado vacío y no ofrece PDF.",
  );

  await page.goto(ambiguousUrl, { waitUntil: "domcontentloaded" });
  await filterRecipient(recipient);
  await runSearch();
  await fiscalRows([7002, 7003]);
  await page.waitForFunction(() =>
    /encontramos 2 facturas con CAE/i.test(
      document.querySelector('[role="status"]')?.textContent,
    ),
  );
  assert.match(
    await page.$eval("h1 + p", (element) => element.textContent),
    /resultados son coincidencias de búsqueda/i,
  );
  assert.equal(await page.$(`tbody a[href="${groupPath}"], tbody a[href^="${groupPath}?"]`), null);
  assert.ok(
    await page.$(
      `tbody a[href="/groups/${fixture.otherGroup.id_travel_group}?section=billing"]`,
    ),
  );
  assert.ok(await page.$('tbody a[href^="/bookings/services/"]'));
  const origin = await page.$('select:has(option[value="groups"])');
  await origin.select("groups");
  assert.equal((await runSearch()).searchParams.get("origin"), "groups");
  await fiscalRows([7003]);
  await origin.select("standard");
  assert.equal((await runSearch()).searchParams.get("origin"), "standard");
  await fiscalRows([7002]);
  console.log(
    "Dos coincidencias: cada comprobante conserva su reserva o grupal de origen.",
  );

  await page.goto(unlinkedUrl, { waitUntil: "domcontentloaded" });
  await filterRecipient(recipient);
  await runSearch();
  await fiscalRows([7008]);
  assert.equal(await page.$('tbody a[href^="/bookings/services/"]'), null);
  assert.equal(await page.$('tbody a[href^="/groups/"]'), null);
  const unlinkedPdf = await get(
    await page.$eval(pdfSelector, (element) => element.getAttribute("href")),
    token,
  );
  assert.equal(unlinkedPdf.status, 200);
  assert.match(
    unlinkedPdf.headers.get("content-disposition"),
    /factura_7008\.pdf/,
  );
  assert.equal(
    Buffer.from(await unlinkedPdf.arrayBuffer())
      .subarray(0, 5)
      .toString(),
    "%PDF-",
  );
  console.log(
    "Fiscal histórico sin reserva ni grupal: aparece sin enlace operativo inventado.",
  );

  assert.equal(
    (await get(requestedUrl.pathname + requestedUrl.search, sellerToken))
      .status,
    403,
  );
  assert.equal((await get(groupInvoices, sellerToken)).status, 403);
  assert.equal((await get(groupInvoices, foreignToken)).status, 404);
  assert.equal((await get(pdfPath, sellerToken)).status, 403);
  assert.equal((await get(pdfPath, foreignToken)).status, 403);
  assert.equal(
    (await get(`/api/invoices/${fixture.crossedInvoice.id_invoice}/pdf`, token))
      .status,
    403,
  );
  assert.equal(
    (await get(`/api/invoices/${fixture.otherInvoice.id_invoice}/pdf`, token))
      .status,
    404,
  );
  assert.equal(
    (await get(requestedUrl.pathname + requestedUrl.search)).status,
    401,
  );
  const deniedContext = await browser.createBrowserContext();
  await deniedContext.setCookie({
    name: "token",
    value: sellerToken,
    url: base,
  });
  const deniedPage = await preparePage(
    await deniedContext.newPage(),
    fiscalWrites,
  );
  const [permissions] = await Promise.all([
    deniedPage.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
        `/api${groupPath}/finance/permissions`,
    ),
    openPage(deniedPage, groupPath),
  ]);
  assert.equal((await permissions.json()).billing, false);
  await deniedPage.waitForFunction(() =>
    document.body.innerText.includes("Grupal QA histórico"),
  );
  assert.equal(
    await deniedPage.$('#panel-facturacion a[href^="/invoices?"]'),
    null,
  );
  assert.deepEqual(fiscalWrites, []);
  assert.deepEqual(await state(fixture), before);
  passed = true;
  console.log(
    "Permisos: vendedor sin grant 403, visitante 401 y otras agencias excluidas. Cero escrituras, enlaces o emisiones.",
  );
} catch (error) {
  if (page) {
    const screenshot = path.join(workspace, "failure.png");
    await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
    console.error("Captura del laboratorio:", screenshot);
    console.error(
      (
        await page.evaluate(() => document.body.innerText).catch(() => "")
      ).slice(-3500),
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
    await db.$transaction(async (tx) => {
      for (const [agency, name] of [
        [fixture.own, marker],
        [fixture.foreign, `${marker} otra agencia`],
      ]) {
        const where = { id_agency: agency.id_agency };
        assert.equal((await tx.agency.findUniqueOrThrow({ where })).name, name);
        await tx.invoice.deleteMany({ where });
        await tx.travelGroupInvoice.deleteMany({ where });
        await tx.travelGroup.deleteMany({ where });
        await tx.booking.deleteMany({ where });
        await tx.agency.delete({ where });
      }
    });
  }
  await db.$disconnect();
  const cleanupDirs = passed
    ? [workspace]
    : [
        path.join(workspace, "app"),
        path.join(workspace, "chrome"),
        path.join(workspace, "downloads"),
      ];
  await Promise.all(
    cleanupDirs.map((dir) => rm(dir, { recursive: true, force: true })),
  );
}
