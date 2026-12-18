// Run with `node tests/groupsRetryBrowser.mjs` after applying the new additive
// migrations to the marked Grupales lab. Use --invoices-only for browser
// issuance, recovery after a dropped response and PDF verification.
// All fixtures and network traffic are local.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, request } from "node:http";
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
const fixtureDir = path.join(root, "tests/fixtures");
const env = localGroupsEnvironment(root, process.env, userInfo().username);
assertLocalGroupsDatabase(env);
const port = Number(process.env.OFISTUR_GROUPS_BROWSER_PORT || "3123");
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const upstream = `http://127.0.0.1:${port}`;
const workspace = await mkdtemp(path.join(tmpdir(), "ofistur-groups-retry-"));
const app = path.join(workspace, "app");
const fiscalTraceFile = path.join(workspace, "fiscal.jsonl");
const invoicesOnly = process.argv.includes("--invoices-only");
const fixtureRole = invoicesOnly ? "administrativo" : "gerente";
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const fixtureMarker = `QA REINTENTOS ${randomUUID()}`;
const today = new Date().toLocaleDateString("sv-SE", {
  timeZone: "America/Argentina/Buenos_Aires",
});

async function seed() {
  return db.$transaction(async (tx) => {
    const { id_agency } = await tx.agency.create({
      data: {
        name: fixtureMarker,
        legal_name: "PRUEBA FICTICIA",
        tax_id: fixtureMarker,
        email: `${randomUUID()}@example.invalid`,
      },
    });
    const agency = { id_agency };
    const { id_user } = await tx.user.create({
      data: {
        ...agency,
        agency_user_id: 1,
        first_name: "QA",
        last_name: "Reintentos",
        email: `${randomUUID()}@example.invalid`,
        password: "NOT-A-LOGIN-CREDENTIAL",
        role: fixtureRole,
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
    await tx.financeConfig.create({
      data: {
        ...agency,
        agency_finance_config_id: 1,
        default_currency_code: "USD",
      },
    });
    await tx.financeCurrency.create({
      data: {
        ...agency,
        agency_finance_currency_id: 1,
        code: "USD",
        name: "Dólar estadounidense",
        is_primary: true,
      },
    });
    const method = await tx.financePaymentMethod.create({
      data: {
        ...agency,
        agency_finance_payment_method_id: 1,
        name: "Efectivo QA",
        code: "cash",
        requires_account: true,
      },
    });
    const account = await tx.financeAccount.create({
      data: {
        ...agency,
        agency_finance_account_id: 1,
        name: "Caja QA",
        currency: "USD",
      },
    });
    const supplier = invoicesOnly ? await tx.operator.create({
      data: { ...agency, agency_operator_id: 1, name: "Operador QA de inventario" },
    }) : null;
    const groups = [];
    for (const [index, label, amount] of [
      [1, "Individual", 40],
      [2, "Lote pasajeros", 30],
      [3, "Lote cuotas", 20],
      ...(invoicesOnly ? [[4, "Histórico", 10]] : []),
    ]) {
      // Shared inventory, with dates only on the passenger's departure.
      const datesOnDeparture = invoicesOnly && index === 1;
      const { id_travel_group } = await tx.travelGroup.create({
        data: {
          ...agency,
          id_user,
          agency_travel_group_id: index,
          name: `Grupal ${label} QA`,
          type: "AGENCIA",
          status: "ACTIVO",
          currency: "USD",
          start_date: datesOnDeparture ? null : new Date("2026-12-01T12:00:00Z"),
          end_date: datesOnDeparture ? null : new Date("2026-12-06T12:00:00Z"),
        },
      });
      const departure = datesOnDeparture
        ? await tx.travelGroupDeparture.create({
            data: {
              ...agency,
              travel_group_id: id_travel_group,
              name: "Salida compartida QA",
              departure_date: new Date("2026-12-20T12:00:00Z"),
              return_date: new Date("2026-12-28T12:00:00Z"),
            },
          })
        : null;
      const { id_client } = await tx.client.create({
        data: {
          ...agency,
          id_user,
          agency_client_id: index,
          first_name: "Pasajero",
          last_name: `${label} QA`,
          phone: "",
          dni_number: `9999990${index}`,
          nationality: "Argentina",
          gender: "X",
        },
      });
      const { id_travel_group_passenger } =
        await tx.travelGroupPassenger.create({
          data: {
            ...agency,
            travel_group_id: id_travel_group,
            agency_travel_group_passenger_id: index,
            client_id: id_client,
            travel_group_departure_id: departure?.id_travel_group_departure,
            status: "CONFIRMADO",
          },
        });
      const { id_travel_group_inventory } =
        await tx.travelGroupInventory.create({
          data: {
            ...agency,
            travel_group_id: id_travel_group,
            agency_travel_group_inventory_id: index,
            inventory_type: "CUPO",
            provider: supplier?.name,
            label: `Servicio ${label} QA`,
            note: datesOnDeparture
              ? '[OFI_INV_META]{"v":1,"pricingMode":"MANUAL","saleUnitPrice":121,"taxable21":13}[/OFI_INV_META]'
              : null,
            total_qty: 8,
            unit_cost: 20,
            currency: "USD",
          },
        });
      const service = 900000000 + id_travel_group_inventory;
      const paymentScope = {
        ...agency,
        travel_group_id: id_travel_group,
        client_id: id_client,
        travel_group_passenger_id: id_travel_group_passenger,
        service_ref: String(service),
        currency: "USD",
        due_date: new Date("2026-12-01T12:00:00Z"),
      };
      await tx.travelGroupClientPayment.create({
        data: {
          ...paymentScope,
          agency_travel_group_client_payment_id: index * 10,
          concept: `Asignación: Servicio ${label} QA`,
          amount: 121,
          metadata: { record_type: "SERVICE_ASSIGNMENT" },
        },
      });
      const installment = await tx.travelGroupClientPayment.create({
        data: {
          ...paymentScope,
          agency_travel_group_client_payment_id: index * 10 + 1,
          concept: `Cuota ${label} QA`,
          amount,
          metadata: { record_type: "PAYMENT_INSTALLMENT" },
        },
      });
      groups.push({
        id: id_travel_group,
        passenger: id_travel_group_passenger,
        client: id_client,
        installment: installment.id_travel_group_client_payment,
        service,
        amount,
      });
    }
    if (invoicesOnly) {
      await tx.serviceCalcConfig.create({
        data: {
          ...agency,
          agency_service_calc_config_id: 1,
          billing_breakdown_mode: "auto",
          use_booking_sale_total: false,
        },
      });
      const alternate = await tx.travelGroupPassenger.create({
        data: {
          ...agency,
          travel_group_id: groups[1].id,
          agency_travel_group_passenger_id: 20,
          client_id: groups[0].client,
          status: "CONFIRMADO",
        },
      });
      const historical = await tx.travelGroupInvoice.create({
        data: {
          ...agency,
          agency_travel_group_invoice_id: 1,
          travel_group_id: groups[3].id,
          travel_group_passenger_id: groups[3].passenger,
          client_id: groups[3].client,
          issue_date: new Date("2026-03-01T12:00:00Z"),
          invoice_number: "INTERNO-ANTERIOR-QA",
          service_refs: [groups[3].service],
          total_amount: 50.25,
          currency: "USD",
          status: "Autorizada",
          type: "B",
          recipient: "Pasajero Histórico QA",
        },
      });
      const denied = await tx.user.create({
        data: {
          ...agency,
          agency_user_id: 2,
          first_name: "QA",
          last_name: "Sin facturación",
          email: `${randomUUID()}@example.invalid`,
          password: "NOT-A-LOGIN-CREDENTIAL",
          role: "vendedor",
        },
      });
      const foreignMarker = `${fixtureMarker} otra agencia`;
      const foreign = await tx.agency.create({
        data: {
          name: foreignMarker,
          legal_name: "PRUEBA FICTICIA AJENA",
          tax_id: foreignMarker,
          email: `${randomUUID()}@example.invalid`,
        },
      });
      const foreignUser = await tx.user.create({
        data: {
          id_agency: foreign.id_agency,
          agency_user_id: 1,
          first_name: "QA",
          last_name: "Otra agencia",
          email: `${randomUUID()}@example.invalid`,
          password: "NOT-A-LOGIN-CREDENTIAL",
          role: "gerente",
        },
      });
      await tx.agencyBillingConfig.create({
        data: {
          id_agency: foreign.id_agency,
          agency_billing_config_id: 1,
          plan_key: "medio",
          billing_users: 3,
          currency: "USD",
          start_date: new Date(),
        },
      });
      return {
        id_agency,
        id_user,
        groups,
        historical,
        denied,
        alternate,
        foreignUser,
        foreignMarker,
      };
    }

    const invoice = await tx.invoice.create({
      data: {
        ...agency,
        agency_invoice_id: 1,
        invoice_number: "80001",
        pto_vta: 1,
        cbte_tipo: 6,
        total_amount: 121,
        currency: "PES",
        status: "Autorizada",
        type: "B",
        recipient: "Pasajero Individual QA",
        client_id: groups[0].client,
        travel_group_id: groups[0].id,
        travel_group_passenger_id: groups[0].passenger,
        payloadAfip: {
          voucherData: {
            PtoVta: 1,
            CbteTipo: 6,
            CbteDesde: 80001,
            CAE: "00000000000042",
            Resultado: "A",
            MonId: "PES",
            MonCotiz: 1,
            DocTipo: 96,
            DocNro: 99999901,
            ImpTotal: 121,
            ImpNeto: 100,
            ImpIVA: 21,
            Iva: [{ Id: 5, BaseImp: 100, Importe: 21 }],
          },
        },
      },
    });
    return { id_agency, id_user, groups, method, account, invoice };
  });
}

async function prepareServer() {
  for (const entry of [
    "src",
    "public",
    "package.json",
    "tsconfig.json",
    "next-env.d.ts",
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
  await cp(
    path.join(root, "next.config.ts"),
    path.join(app, "next.base.config.ts"),
  );
  await writeFile(
    path.join(app, "next.config.ts"),
    `import base from "./next.base.config";
export default async function config(...args) {
  const resolved = typeof base === "function" ? await base(...args) : base;
  return {
    ...resolved,
    webpack(config, context) {
      const next = resolved.webpack?.(config, context) ?? config;
      next.plugins.push(new context.webpack.NormalModuleReplacementPlugin(
        /^@\\/services\\/afip\\/afipConfig$/, ${JSON.stringify(path.join(fixtureDir, "groupFiscalSimulator.mjs"))},
      ));
      return next;
    },
  };
};
`,
  );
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
  env.NEXT_FONT_GOOGLE_MOCKED_RESPONSES = path.join(workspace, "fonts.cjs");
  env.OFISTUR_TEST_FISCAL_TRACE = fiscalTraceFile;
  env.OFISTUR_TEST_FISCAL_LOST_AUTHORIZATION = invoicesOnly ? "" : "1";
  env.OFISTUR_TEST_FISCAL_REJECT_DOC = invoicesOnly ? "99999903" : "";
  env.OFISTUR_TEST_FISCAL_CUIT = invoicesOnly ? "20000000028" : "";
  env.OFISTUR_TEST_FISCAL_VOUCHERS = invoicesOnly
    ? path.join(workspace, "simulated-vouchers.json")
    : "";
  await writeFile(
    env.NEXT_FONT_GOOGLE_MOCKED_RESPONSES,
    `module.exports = ${JSON.stringify({ [googleUrl]: css })};`,
  );
  return spawn(
    process.execPath,
    [
      "--require",
      path.join(fixtureDir, "groupRetryLoopbackOnly.cjs"),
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
        NODE_OPTIONS: `--require=${path.join(fixtureDir, "groupRetryLoopbackOnly.cjs")}`,
      },
      stdio: "inherit",
    },
  );
}

const responsePdfs = new Map();
async function runProxy() {
  const drops = new Set();
  const writes = [];
  const pdfs = [];
  const proxy = createServer((incoming, downstream) => {
    const pathname = new URL(incoming.url, upstream).pathname;
    const track =
      incoming.method === "POST" &&
      /^\/api\/groups\/\d+\/(bulk\/collect|finance\/(receipts|credit-notes|invoices))$/.test(
        pathname,
      );
    const requestChunks = [];
    if (track) incoming.on("data", (chunk) => requestChunks.push(chunk));
    const forwarded = request(
      new URL(incoming.url, upstream),
      {
        method: incoming.method,
        headers: track
          ? { ...incoming.headers, "accept-encoding": "identity" }
          : incoming.headers,
      },
      (source) => {
        if (
          incoming.method === "GET" &&
          /^\/api\/invoices\/[^/]+\/pdf$/.test(pathname)
        ) {
          pdfs.push({
            pathname,
            status: source.statusCode,
            headers: source.headers,
          });
        }
        if (pathname.startsWith("/api/credit-notes/") && pathname.endsWith("/pdf")) {
          const chunks = [];
          source.on("data", (chunk) => chunks.push(chunk));
          source.once("end", () => responsePdfs.set(pathname, Buffer.concat(chunks)));
        }
        if (!track) {
          downstream.writeHead(source.statusCode, source.headers);
          source.pipe(downstream);
          return;
        }
        const chunks = [];
        source.on("data", (chunk) => chunks.push(chunk));
        source.once("end", () => {
          const bytes = Buffer.concat(chunks);
          const dropped =
            source.statusCode >= 200 &&
            source.statusCode < 300 &&
            drops.delete(pathname);
          const payload = JSON.parse(Buffer.concat(requestChunks).toString());
          const body = source.headers["content-type"]?.includes(
            "application/json",
          )
            ? JSON.parse(bytes.toString())
            : bytes.toString().slice(0, 2000);
          writes.push({
            pathname,
            status: source.statusCode,
            payload,
            body,
            dropped,
          });
          if (dropped) {
            // The application has committed and replied. Send only the beginning
            // of its response so Chrome cannot transparently retry the request.
            downstream.writeHead(source.statusCode, {
              "content-type": source.headers["content-type"],
              "content-length": bytes.length,
              connection: "close",
            });
            downstream.write(bytes.subarray(0, 1), () => downstream.destroy());
          } else {
            downstream.writeHead(source.statusCode, source.headers);
            downstream.end(bytes);
          }
        });
      },
    );
    forwarded.once("error", (error) => downstream.destroy(error));
    incoming.pipe(forwarded);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  return {
    proxy,
    drops,
    writes,
    pdfs,
    base: `http://127.0.0.1:${proxy.address().port}`,
  };
}

async function until(fn, label, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Tiempo agotado: ${label}`);
}

const button = async (page, selector, label) => {
  const handle = await page.waitForFunction(
    (query, text) =>
      Array.from(document.querySelectorAll(query)).find(
        (el) =>
          el.textContent.trim() === text &&
          el.getBoundingClientRect().width > 0 &&
          !el.disabled,
      ),
    {},
    selector,
    label,
  );
  await handle.asElement().click();
};

const recoverNote = (page) =>
  button(page, "#panel-facturacion button", "Recuperar nota de crédito");

async function recoverReceipt(page, base, route, key, receiptId) {
  const [replay] = await Promise.all([
    page.waitForResponse(
      (response) => response.url() === `${base}${route}?request_key=${key}`,
    ),
    button(page, "#panel-cobros button", "Consultar cobro"),
  ]);
  assert.equal(replay.status(), 200);
  assert.equal((await replay.json()).receipt.id_receipt, receiptId);
  const link = await page.waitForSelector(
    `#panel-cobros aside[aria-label="Recuperación de cobros"] a[href$="/receipts/${receiptId}/pdf"]`,
    { visible: true },
  );
  const href = await link.evaluate((element) => element.href);
  assert.equal(href, `${base}${route}/${receiptId}/pdf`);
  return href;
}

async function browserBalance(base, cookie, group, collected) {
  const response = await fetch(
    `${base}/api/groups/${group.id}/finance/summary?scope=all`,
    { headers: { cookie } },
  );
  assert.equal(response.status, 200);
  const { summary } = await response.json();
  const usd = summary.currencies.find((row) => row.currency === "USD");
  assert.equal(usd.collected, collected);
  assert.equal(usd.passengerBalance, 121 - collected);
  return { collected: usd.collected, balance: usd.passengerBalance };
}

async function presentReceipt(group, fixture) {
  const receipts = await db.travelGroupReceipt.findMany({
    where: { travel_group_id: group.id, id_agency: fixture.id_agency },
  });
  assert.equal(receipts.length, 1);
  assert.equal(Number(receipts[0].amount), group.amount);
  assert.ok(
    receipts[0].account === fixture.account.name ||
      receipts[0].metadata?.payments?.some(
        (line) => line.account_id === fixture.account.id_account,
      ),
  );
  const installment = await db.travelGroupClientPayment.findUniqueOrThrow({
    where: { id_travel_group_client_payment: group.installment },
  });
  assert.equal(installment.status, "PAGADA");
  assert.equal(installment.receipt_id, receipts[0].id_travel_group_receipt);
  assert.equal(
    await db.travelGroupClientPayment.count({
      where: {
        id_agency: fixture.id_agency,
        travel_group_id: group.id,
        status: "PENDIENTE",
        metadata: { path: ["record_type"], equals: "PAYMENT_INSTALLMENT" },
      },
    }),
    0,
  );
  return receipts[0].id_travel_group_receipt;
}

async function testBookingPrice(page, base, fixture) {
  const agency = { id_agency: fixture.id_agency };
  const date = new Date("2026-12-01T12:00:00Z");
  await db.serviceCalcConfig.upsert({
    where: agency,
    create: {
      ...agency,
      agency_service_calc_config_id: 1,
      use_booking_sale_total: true,
    },
    update: { use_booking_sale_total: true },
  });
  const operator = await db.operator.create({
    data: { ...agency, agency_operator_id: 1, name: "Operador de prueba" },
  });
  const booking = await db.booking.create({
    data: {
      ...agency,
      agency_booking_id: 1,
      id_user: fixture.id_user,
      titular_id: fixture.groups[0].client,
      pax_count: 1,
      status: "Abierta",
      clientStatus: "Pendiente",
      operatorStatus: "Pendiente",
      details: "Paquete de prueba",
      invoice_type: "",
      departure_date: date,
      return_date: date,
      use_booking_sale_total_override: null,
    },
  });
  await db.service.create({
    data: {
      ...agency,
      booking_id: booking.id_booking,
      id_operator: operator.id_operator,
      type: "Traslado",
      description: "Traslado de prueba",
      destination: "Prueba",
      reference: "",
      currency: "ARS",
      sale_price: 0,
      cost_price: 900,
      departure_date: date,
      return_date: date,
    },
  });
  const where = { id_booking: booking.id_booking };
  const options = { waitUntil: "domcontentloaded", timeout: 90_000 };
  await page.goto(base + "/balances", options);
  await page.waitForFunction(() =>
    document.querySelector("table")?.innerText.includes("Total sin cargar"),
  );
  // Tanto la herencia como la excepción explícita deben sobrevivir al guardado.
  for (const override of [null, true]) {
    if (override) {
      await db.booking.update({
        where,
        data: { use_booking_sale_total_override: true, sale_totals: {} },
      });
    }
    await page.goto(base + "/bookings/services/" + booking.id_booking, options);
    await page.waitForFunction(() =>
      document.body.innerText.includes("Falta cargar y guardar el precio pactado."),
    );
    await page.locator('input[placeholder="ARS 0,00"]').fill("123456");
    await button(page, "button", "Guardar venta");
    await until(async () => {
      const saved = await db.booking.findUniqueOrThrow({ where });
      return saved.sale_totals?.ARS === 123456;
    }, "guardar precio del paquete");
    const saved = await db.booking.findUniqueOrThrow({ where });
    assert.equal(saved.use_booking_sale_total_override, override);
  }
  await db.serviceCalcConfig.update({
    where: agency,
    data: { use_booking_sale_total: false },
  });
  await page.reload(options);
  await page.waitForFunction(() =>
    document
      .querySelector('input[placeholder="ARS 0,00"]')
      ?.value.includes("123.456"),
  );
  console.log("Reserva local verificada con modalidad heredada y propia.");
}

async function testInvoiceIssuance({
  base,
  drops,
  writes,
  reportWrite,
  cookie,
  pdfs,
}) {
  const downloadPath = path.join(workspace, "downloads");
  await mkdir(downloadPath);
  browser = await puppeteer.launch({
    headless: true,
    pipe: true,
    userDataDir: path.join(workspace, "chrome-invoice"),
    args: [
      "--disable-background-networking",
      "--no-first-run",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    ],
  });
  const context = await browser.createBrowserContext({
    downloadBehavior: { policy: "allow", downloadPath },
  });
  await context.setCookie({
    name: "token",
    value: cookie.slice("token=".length),
    url: base,
  });
  page = await context.newPage();
  page.on("pageerror", (error) => console.error("Chrome:", error.stack));
  page.setDefaultTimeout(40_000);
  await page.setViewport({ width: 1440, height: 1080 });
  await page.emulateTimezone("America/Argentina/Buenos_Aires");
  await page.setRequestInterception(true);
  let stalledRates = 0;
  let holdSubmission = false;
  let heldKey;
  page.on("request", (request) => {
    if (holdSubmission && request.method() === "POST" &&
        request.url() === base + routes(fixture.groups[0])) {
      heldKey = JSON.parse(request.postData()).idempotencyKey;
      holdSubmission = false;
      return;
    }
    if (request.url().startsWith(`${base}/api/exchangeRate?`)) {
      // A stalled quote must not block or overwrite a value typed by the user.
      stalledRates++;
      return;
    }
    if (request.url().startsWith(`${base}/`) || request.url().startsWith("data:"))
      void request.continue();
    else void request.abort();
  });
  const failures = [];
  page.on("requestfailed", (request) => {
    if (request.method() === "POST")
      failures.push(new URL(request.url()).pathname);
  });

  const where = { id_agency: fixture.id_agency };
  const routes = (group) => `/api/groups/${group.id}/finance/invoices`;
  const headers = (session = cookie) => ({
    cookie: session,
    "content-type": "application/json",
  });
  const call = (route, session, body) =>
    fetch(base + route, {
      method: body ? "POST" : "GET",
      headers: headers(session),
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
    });
  const trace = async () =>
    (
      await readFile(fiscalTraceFile, "utf8").catch((error) => {
        if (error.code === "ENOENT") return "";
        throw error;
      })
    )
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));

  async function open(group) {
    await page.goto(`${base}/groups/${group.id}`, {
      waitUntil: "domcontentloaded",
      timeout: 90_000,
    });
    await button(page, "nav button, nav button span", "Facturación");
    await page.waitForSelector("#panel-facturacion", { visible: true });
  }

  async function selectPassenger(passengerId, name) {
    const selector = "#panel-facturacion select";
    await page.waitForSelector(selector, { visible: true });
    assert.deepEqual(await page.select(selector, String(passengerId)), [String(passengerId)]);
    await page.waitForFunction(
      (recipient) =>
        document.querySelector("#panel-facturacion select")?.selectedOptions[0]?.text === recipient &&
        !document.querySelector("#panel-facturacion")?.innerText.includes("Cargando facturación"),
      {},
      name,
    );
  }

  const service = '#invoice-form-body button[title^="Servicio N°"]';
  const submit = '#invoice-form-body button[type="submit"]';
  async function selectInvoiceService() {
    await page
      .locator('#panel-facturacion [aria-controls="invoice-form-body"]')
      .click();
    await page.waitForSelector(service, { visible: true });
    assert.equal(await page.$("#manualBase21"), null);
    await page.locator(service).click();
  }

  async function fillInvoice({ waitForRateTimeout = false } = {}) {
    await selectInvoiceService();
    await page.waitForSelector("#manualBase21", { visible: true });
    assert.equal(await page.$eval(submit, (button) => button.disabled), true);
    assert.equal(await page.$eval("#manualBase21", (input) => input.value), "");
    assert.match(await page.$eval("#invoice-form-body", (el) => el.innerText), /Completá el desglose fiscal/);
    if (waitForRateTimeout) {
      await page.waitForFunction(
        () => document.querySelector("#invoice-form-body").innerText.includes("No pudimos mostrar la cotización"),
        { timeout: 16_000 },
      );
    }
    assert.equal(
      await page.$eval(
        '#invoice-form-body input[name="tipoFactura"]',
        (input) => input.value,
      ),
      "6",
    );
    // The native date picker writes through the prototype setter before React
    // sees its change event. Puppeteer's direct fill leaves this field unset.
    await page.$eval(
      "#invoice-form-body #invoiceDate",
      (input, value) => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
      today,
    );
    await page.locator("#manualBase10_5").fill("200");
    await page.waitForFunction(() => document.querySelector("#manualIva10_5")?.value === "US$ 21,00");
    await page.locator(service).click();
    await page.waitForFunction(() => !document.querySelector("#manualBase10_5"));
    await page.locator(service).click();
    await page.waitForSelector("#manualBase21");
    assert.equal(await page.$eval("#manualIva10_5", (input) => input.value), "");
    await page.locator("#manualBase21").fill("100");
    await page.waitForFunction(() => document.querySelector("#manualIva21")?.value === "US$ 21,00");
    assert.match(await page.$eval("#invoice-form-body output", (output) => output.value), /121,00/);
    await page.locator("#invoice-form-body #exchangeRate").fill("1500");
    assert.ok(stalledRates > 0);
    await page.waitForFunction(
      () => document.querySelector("#exchangeRate")?.value === "1500" &&
        !document.querySelector("#invoice-form-body .animate-spin") &&
        !/Consultando la cotización|Completá el desglose fiscal/.test(document.querySelector("#invoice-form-body").innerText),
      { timeout: 2500 },
    );
    const invalid = await page.$$eval(
      "#invoice-form-body input:invalid",
      (inputs) => inputs.map((input) => [input.name, input.validationMessage]),
    );
    assert.deepEqual(invalid, []);
  }

  async function confirmInvoice(accept, automatic = false) {
    await page.focus(submit);
    assert.ok(
      await page.$eval(
        submit,
        (button) => button === document.activeElement && !button.disabled,
      ),
    );
    const prompt = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("No apareció la confirmación fiscal en Chrome")),
        42_000,
      );
      page.once("dialog", async (dialog) => {
        clearTimeout(timer);
        try {
          const state = { type: dialog.type(), message: dialog.message() };
          if (accept) await dialog.accept();
          else await dialog.dismiss();
          resolve(state);
        } catch (error) {
          reject(error);
        }
      });
    });
    const [{ type, message }] = await Promise.all([
      prompt,
      page.keyboard.press("Space"),
    ]);
    assert.equal(type, "confirm");
    assert.match(message, /Factura B/i);
    assert.match(message, automatic ? /Total automático · USD 121,00/ : /Total manual · USD 121,00/);
    assert.ok(message.includes(today), message);
    return message;
  }

  async function savedInvoice(group, expectedNumber, expectedRate = 1500) {
    const invoice = await db.invoice.findFirstOrThrow({
      where: { ...where, travel_group_id: group.id },
      include: { InvoiceItem: true },
    });
    assert.equal(invoice.travel_group_passenger_id, group.passenger);
    assert.equal(invoice.client_id, group.client);
    assert.equal(invoice.bookingId_booking, null);
    assert.equal(invoice.invoice_number, `1-6-${expectedNumber}`);
    assert.equal(invoice.pto_vta, 1);
    assert.equal(invoice.cbte_tipo, 6);
    assert.equal(invoice.status, "Autorizada");
    assert.equal(invoice.total_amount, 121);
    assert.equal(invoice.currency, "DOL");
    const voucher = invoice.payloadAfip.voucherData;
    assert.equal(String(voucher.CbteFch), today.replace(/-/g, ""));
    assert.equal(voucher.CbteDesde, expectedNumber);
    assert.equal(voucher.MonId, "DOL");
    assert.equal(voucher.MonCotiz, expectedRate);
    assert.equal(voucher.PtoVta, 1);
    assert.equal(voucher.ImpNeto, 100);
    assert.equal(voucher.ImpIVA, 21);
    assert.match(voucher.CAE, /^\d{14}$/);
    assert.deepEqual(
      invoice.InvoiceItem.map((item) => [
        item.serviceId,
        item.group_service_ref,
      ]),
      [[null, group.service]],
    );
    return invoice;
  }

  const [normal, loss, deniedByProvider, historicalGroup] = fixture.groups;
  await open(historicalGroup);
  await button(
    page,
    "#panel-facturacion summary",
    "Registros internos históricos (1)",
  );
  const history = await page.waitForSelector(
    '#panel-facturacion a[href^="/invoices?buscar=historico"]',
    { visible: true },
  );
  assert.match(
    await history.evaluate((link) => link.closest("li").textContent),
    /INTERNO-ANTERIOR-QA.*50,25 USD/,
  );
  assert.equal(
    await page.$('#panel-facturacion a[href^="/api/invoices/"]'),
    null,
  );
  assert.deepEqual(await trace(), []);
  await selectInvoiceService();
  await page.waitForFunction(() =>
    document.querySelector("#invoice-form-body")?.innerText.includes("bloqueada para evitar duplicados"),
  );
  assert.equal(await page.$eval(submit, (button) => button.disabled), true);
  assert.equal(await page.$("#manualBase21"), null);
  assert.equal(writes.length, 0);
  // A stale tab or direct request must still be rejected by the API.
  const historicalAttempt = await call(routes(historicalGroup), cookie, {
    passengerId: historicalGroup.passenger,
    services: [historicalGroup.service],
    idempotencyKey: randomUUID(),
  });
  assert.equal(historicalAttempt.status, 409);
  assert.equal(
    (await historicalAttempt.json()).code,
    "GROUP_BILLING_INTERNAL_HISTORY_REVIEW",
  );
  assert.deepEqual(await trace(), []);
  assert.deepEqual(await db.travelGroupInvoice.findMany({ where }), [
    fixture.historical,
  ]);
  console.log(
    "El guard histórico detuvo la emisión antes de llamar a ARCA y conservó el registro interno.",
  );

  await open(normal);
  await fillInvoice({ waitForRateTimeout: true });
  assert.match(await confirmInvoice(false), /Pasajero Individual QA/);
  // A legacy margin estimate alone must never populate the invoice. Edit the
  // actual inventory form, then reload and issue from a fresh passenger context.
  await button(page, "nav button, nav button span", "Pasajeros y servicios");
  await page.locator(`#group-inventory-${normal.service - 900000000} [aria-label="Editar servicio"]`).click();
  const toggle = '#panel-servicios fieldset input[type="checkbox"]';
  await page.locator(toggle).click();
  await page.locator('#panel-servicios input[name="vat21"]').fill("10,50");
  const cost = await page.waitForFunction(() =>
    [...document.querySelectorAll("#panel-servicios label")].find(
      (el) => el.innerText.includes("Costo total de reserva"),
    )?.querySelector("input"),
  );
  await cost.asElement().click({ clickCount: 3 });
  await page.keyboard.type("484");
  await page.waitForFunction(() => document.querySelector("#panel-servicios fieldset")
    ?.innerText.includes("Base 21% 100,00 · IVA 21,00"));
  // Same total, this time all VAT comes from cost and commission is zero.
  // The PDF must still show the service label against the taxable amount.
  await cost.asElement().click({ clickCount: 3 });
  await page.keyboard.type("968");
  await page.locator('#panel-servicios input[name="vat21"]').fill("21");
  await page.waitForFunction(() => document.querySelector("#panel-servicios fieldset")
    ?.innerText.includes("Base 21% 100,00 · IVA 21,00"));
  const checks = await page.$$(toggle);
  assert.equal(checks.length, 2);
  await checks[1].click();
  const inventoryWrite = page.waitForResponse((r) =>
    r.request().method() === "PATCH" && r.url().includes("/inventories/"));
  await button(page, "#panel-servicios button", "Guardar servicio");
  const saved = await inventoryWrite;
  assert.ok(saved.ok(), await saved.text());
  const inventory = await db.travelGroupInventory.findUniqueOrThrow({
    where: { id_travel_group_inventory: normal.service - 900000000 },
  });
  assert.match(inventory.note, /"taxable21":13/);
  assert.match(inventory.note, /"transferFeePct":2\.4\b/);
  assert.equal(inventory.travel_group_departure_id, null);
  assert.equal(JSON.parse(saved.request().postData()).assigned_qty, undefined);
  assert.match(inventory.note, /"vat21":21\b/);
  await open(normal);
  await selectInvoiceService();
  await page.waitForFunction(() => document.querySelector("#invoice-form-body")
    ?.innerText.includes("Desglose fiscal automático"));
  assert.equal(await page.$("#manualBase21"), null);
  await button(page, "#invoice-form-body button", "Usar importes manuales");
  await page.locator("#manualBase21").fill("50");
  await page.waitForFunction(() => document.querySelector("#manualIva21")?.value === "US$ 10,50");
  await button(page, "#invoice-form-body button", "Volver al cálculo automático");
  await page.$eval("#invoice-form-body #invoiceDate", (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, today);
  await page.locator("#invoice-form-body #exchangeRate").fill("1500");
  assert.match(await confirmInvoice(false, true), /Pasajero Individual QA/);
  console.log("Desglose confirmado al editar el servicio, recarga y alternancia entre cálculo automático y manual verificadas.");
  assert.equal(
    writes.filter(({ pathname }) => pathname === routes(normal)).length,
    0,
  );
  assert.deepEqual(await trace(), []);
  // Simulate a request that never reaches the server. Wait for the actual
  // client deadline, then verify same-key recovery without a second issuance.
  holdSubmission = true;
  assert.match(await confirmInvoice(true, true), /Pasajero Individual QA/);
  await page.waitForFunction(
    () => document.querySelector("#panel-facturacion")?.innerText.includes("Verificando la emisión"),
  );
  await page.waitForFunction(
    () => document.querySelector("#panel-facturacion")?.innerText.includes("No inicies otra emisión"),
    { timeout: 75_000 },
  );
  assert.ok(heldKey);
  assert.equal(await page.$("#invoice-form-body"), null);
  assert.deepEqual(await trace(), []);
  await button(page, "#panel-facturacion button", "Recuperar factura");
  const missing = await reportWrite(routes(normal), 0);
  assert.equal(missing.payload.requestKey, heldKey);
  assert.equal(missing.body.attemptStatus, "NOT_FOUND");
  await page.waitForFunction(() => document.querySelector("#invoice-form-body")
    ?.innerText.includes("Desglose fiscal automático"));
  assert.equal(await page.$("#manualBase21"), null);
  assert.deepEqual(await trace(), []);
  assert.match(await confirmInvoice(true, true), /Pasajero Individual QA/);
  const normalCommit = await reportWrite(routes(normal), 1);
  assert.equal(normalCommit.payload.manualTotals, undefined);
  assert.deepEqual(normalCommit.payload.description21, ["Servicio Individual QA"]);
  assert.deepEqual(normalCommit.payload.descriptionNonComputable, []);
  assert.ok(normalCommit.payload.inventoryTaxRevisions[normal.service]);
  assert.equal(normalCommit.payload.idempotencyKey, heldKey);
  assert.ok(normalCommit.status < 300, JSON.stringify(normalCommit.body));
  assert.equal(normalCommit.body.invoices.length, 1);
  const first = await savedInvoice(normal, 1);
  assert.equal(Number(first.payloadAfip.voucherData.FchServDesde), 20261220);
  assert.equal(Number(first.payloadAfip.voucherData.FchServHasta), 20261228);
  console.log("Cotización lenta, espera agotada, misma clave, fechas de salida y una sola factura verificadas.");
  assert.equal(normalCommit.body.invoices[0].id_invoice, first.id_invoice);
  const fiscalLedger = await call(
    `/api/invoices?from=${today}&to=${today}&origin=groups&fiscal=1`,
  );
  assert.equal(fiscalLedger.status, 200);
  assert.deepEqual(
    (await fiscalLedger.json()).invoices.map((invoice) => invoice.id_invoice),
    [first.id_invoice],
  );
  const cae = first.payloadAfip.voucherData.CAE;
  await page.waitForFunction(
    (cae) => {
      const billing = document.querySelector("#panel-facturacion");
      return (
        billing?.innerText.includes(cae) && billing.innerText.includes("1-1")
      );
    },
    {},
    cae,
  );
  const pdfLink = await page.waitForSelector(
    '#panel-facturacion a[href^="/api/invoices/"][href$="/pdf"]',
    { visible: true },
  );
  // A refresh can issue a new public URL for the same invoice between render and click.
  const previousDownloads = pdfs.length;
  await pdfLink.click();
  const request = await until(
    () => pdfs[previousDownloads],
    "descarga del PDF autorizado",
  );
  const pdfPath = request.pathname;
  assert.equal(request.status, 200);
  assert.match(request.headers["content-type"], /^application\/pdf/);
  const filename = `factura_${first.agency_invoice_id}.pdf`;
  assert.match(
    request.headers["content-disposition"],
    new RegExp(filename.replace(".", "\\.")),
  );
  const pdf = path.join(downloadPath, filename);
  const bytes = await until(
    () => readFile(pdf).catch(() => undefined),
    filename,
  );
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(bytes.length > 5000);
  const { pages, text: pdfText } = await readInvoicePdf(pdf);
  assert.equal(pages, 1, "La factura de un ítem debe caber en una sola página");
  const localDate = today.split("-").reverse().join("/");
  assert.match(pdfText, /Pto\. Venta:\s*1\b/);
  assert.match(pdfText, /\bN°:\s*1\b/);
  assert.ok(pdfText.includes(localDate), pdfText);
  assert.match(pdfText, /Moneda:\s*DOL\b/);
  assert.ok(pdfText.includes("Pasajero Individual QA"), pdfText);
  assert.match(pdfText, /Servicio\s+Individual\s+QA/);
  assert.ok(pdfText.includes(cae), pdfText);
  assert.match(pdfText, /Vto\. CAE:\s*01\/01\/2099/);
  console.log(
    "Factura nueva en Chrome: confirmación, autorización, número, CAE y contenido del PDF USD verificados.",
  );

  await db.travelGroupInventory.update({
    where: { id_travel_group_inventory: loss.service - 900000000 },
    data: { note: inventory.note, unit_cost: inventory.unit_cost },
  });
  await db.serviceCalcConfig.update({
    where,
    data: { billing_breakdown_mode: "manual", use_booking_sale_total: true },
  });
  await open(loss);
  await selectPassenger(loss.passenger, "Pasajero Lote pasajeros QA");
  await fillInvoice();
  assert.match(await page.$eval("#invoice-form-body", el => el.innerText), /agencia usa el desglose manual/);
  // The optional quote can still be pending when requesting authorization.
  await page.click("#invoice-form-body #exchangeRate", { clickCount: 3 });
  await page.keyboard.press("Backspace");
  await page.waitForFunction(
    () => document.querySelector("#exchangeRate")?.value === "" &&
      document.querySelector("#invoice-form-body")?.innerText.includes("Consultando la cotización"),
    { timeout: 4000 },
  );
  drops.add(routes(loss));
  await confirmInvoice(true);
  const lost = await reportWrite(routes(loss), 0);
  assert.equal(lost.dropped, true, JSON.stringify(lost.body));
  await until(
    () => failures.includes(routes(loss)),
    "respuesta de emisión truncada en Chrome",
  );
  assert.equal(lost.payload.exchangeRate, undefined);
  const second = await savedInvoice(loss, 2, 1); // FEParamGetCotizacion in the simulator
  const attemptStatus = async (passengerId) => {
    const query = new URLSearchParams({
      passengerId: String(passengerId),
      requestKey: lost.payload.idempotencyKey,
    });
    const response = await call(`${routes(loss)}?${query}`);
    assert.equal(response.status, 200);
    return response.json();
  };
  const confirmedStatus = await attemptStatus(loss.passenger);
  assert.equal(confirmedStatus.attemptStatus, "PERSISTED");
  assert.equal(confirmedStatus.invoices[0].id_invoice, second.id_invoice);
  const otherStatus = await attemptStatus(
    fixture.alternate.id_travel_group_passenger,
  );
  assert.equal(otherStatus.attemptStatus, "NOT_FOUND");
  assert.deepEqual(otherStatus.invoices, []);
  await open(loss);
  await selectPassenger(
    fixture.alternate.id_travel_group_passenger,
    "Pasajero Individual QA",
  );
  await page.waitForFunction(() =>
    document
      .querySelector("#panel-facturacion")
      ?.innerText.includes("Asignar servicios al pasajero para facturar"),
  );
  assert.equal(
    await page.$('#panel-facturacion [aria-controls="invoice-form-body"]'),
    null,
  );
  assert.equal(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll("#panel-facturacion button")).some(
        (element) => element.textContent.trim() === "Recuperar factura",
      ),
    ),
    false,
  );
  assert.equal(
    await page.$('#panel-facturacion a[href^="/api/invoices/"]'),
    null,
  );
  await selectPassenger(loss.passenger, "Pasajero Lote pasajeros QA");
  await page.waitForFunction(() =>
    /Pasajero Lote pasajeros QA/.test(
      Array.from(document.querySelectorAll("#panel-facturacion button")).find(
        (element) => element.textContent.trim() === "Recuperar factura",
      )?.parentElement.textContent,
    ),
  );
  await button(page, "#panel-facturacion button", "Recuperar factura");
  const recovered = await reportWrite(routes(loss), 1);
  assert.deepEqual(recovered.payload, {
    action: "recover",
    passengerId: loss.passenger,
    requestKey: lost.payload.idempotencyKey,
  });
  assert.ok(recovered.status < 300, JSON.stringify(recovered.body));
  assert.equal(recovered.body.invoices[0].id_invoice, second.id_invoice);
  assert.equal(
    recovered.body.invoices[0].payloadAfip.voucherData.CAE,
    second.payloadAfip.voucherData.CAE,
  );
  await page.waitForSelector(
    '#panel-facturacion a[href^="/api/invoices/"][href$="/pdf"]',
    { visible: true },
  );
  assert.equal(
    await db.invoice.count({ where: { ...where, travel_group_id: loss.id } }),
    1,
  );
  console.log(
    "Respuesta cortada después del guardado: cambiar de pasajero conserva su contexto y volver a recuperar devuelve el mismo número y CAE.",
  );

  // El inventario de la salida no es una venta del pasajero alternativo.
  const alternateId = fixture.alternate.id_travel_group_passenger;
  await selectPassenger(alternateId, "Pasajero Individual QA");
  await button(page, "nav button, nav button span", "Cobros");
  await button(
    page,
    "#panel-cobros button",
    "Asignar servicios o definir el precio del pasajero para cobrar",
  );
  await page.waitForSelector("#group-passenger-sale", { visible: true });
  assert.equal(
    await page.$eval(
      "#group-passenger-sale",
      (el) => el === document.activeElement,
    ),
    true,
  );
  await db.travelGroupPassenger.update({
    where: { id_travel_group_passenger: alternateId },
    data: {
      metadata: { use_sale_total_override: true, sale_totals: { USD: 300 } },
    },
  });
  await open(loss);
  await selectPassenger(alternateId, "Pasajero Individual QA");
  await page.waitForFunction(() =>
    document
      .querySelector("#panel-facturacion")
      ?.innerText.includes("Precio pactado con el pasajero"),
  );
  assert.equal(
    await page.$('#panel-facturacion [aria-controls="invoice-form-body"]'),
    null,
  );
  await button(page, "nav button, nav button span", "Cobros");
  await button(page, "#panel-cobros button p", "Agregar recibo");
  await page.waitForSelector("#panel-cobros form", { visible: true });
  assert.doesNotMatch(
    await page.$eval("#panel-cobros form", (el) => el.innerText),
    /Servicio Lote pasajeros QA/,
  );

  await db.travelGroupPassenger.update({
    where: { id_travel_group_passenger: deniedByProvider.passenger },
    data: {
      metadata: { use_sale_total_override: true, sale_totals: { USD: 300 } },
    },
  });
  await open(deniedByProvider);
  await fillInvoice();
  assert.match(
    await confirmInvoice(true),
    /Precio total pactado con el pasajero · USD 300,00/,
  );
  const rejected = await reportWrite(routes(deniedByProvider), 0);
  assert.ok(rejected.status >= 400, JSON.stringify(rejected.body));
  assert.equal(rejected.body.canStartAgain, true);
  assert.equal(
    await db.invoice.count({
      where: { ...where, travel_group_id: deniedByProvider.id },
    }),
    0,
  );
  assert.equal(
    await page.$('#panel-facturacion a[href^="/api/invoices/"]'),
    null,
  );
  await page.waitForFunction(() =>
    /rechazo|rechazó|rechazada/i.test(
      document.querySelector('#panel-facturacion [role="alert"]')?.innerText,
    ),
  );

  async function sessionFor(user) {
    return `token=${await new SignJWT({
      id_user: user.id_user,
      id_agency: user.id_agency,
      role: user.role,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(env.JWT_SECRET))}`;
  }
  const [seller, foreign] = await Promise.all([
    sessionFor(fixture.denied),
    sessionFor(fixture.foreignUser),
  ]);
  assert.equal((await call(routes(normal), seller)).status, 403);
  assert.equal(
    (await call(routes(normal), seller, normalCommit.payload)).status,
    403,
  );
  assert.equal((await call(routes(normal), foreign)).status, 404);
  assert.equal(
    (await call(routes(normal), foreign, normalCommit.payload)).status,
    404,
  );
  assert.equal((await call(pdfPath, seller)).status, 403);
  assert.equal((await call(pdfPath, foreign)).status, 403);
  assert.equal(await db.booking.count({ where }), 0);
  assert.equal(await db.invoice.count({ where }), 2);
  assert.deepEqual(await db.travelGroupInvoice.findMany({ where }), [
    fixture.historical,
  ]);
  assert.deepEqual(
    (await trace())
      .filter(({ operation }) => operation === "issue")
      .map(({ type, number, payload }) => [
        type,
        number,
        Number(payload.DocNro),
      ]),
    [
      [6, 1, 99999901],
      [6, 2, 99999902],
      [6, 3, 99999903],
    ],
  );
  console.log(
    "ARCA simulado: un envío por pasajero, rechazo sin factura ni PDF, permisos respetados e histórico intacto.",
  );
}

async function readInvoicePdf(pdf) {
  if (process.platform === "darwin") {
    const script = path.join(workspace, "invoice-pdf-text.swift");
    await writeFile(
      script,
      `import Foundation\nimport PDFKit\nlet document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!\nprint(document.pageCount)\nprint(document.string ?? "")\n`,
    );
    const [count, ...lines] = execFileSync(
      "/usr/bin/swift",
      [
        "-module-cache-path",
        path.join(workspace, "swift-modules"),
        script,
        pdf,
      ],
      {
        encoding: "utf8",
        timeout: 60_000,
      },
    ).split("\n");
    return { pages: Number(count), text: lines.join("\n") };
  }
  const options = { encoding: "utf8", timeout: 10_000 };
  const info = execFileSync("pdfinfo", [pdf], options);
  const pdfText = execFileSync("pdftotext", ["-layout", pdf, "-"], options);
  return { pages: Number(info.match(/^Pages:\s+(\d+)$/m)?.[1]), text: pdfText };
}

let fixture;
let server;
let browser;
let transport;
let page;
try {
  const [owner] =
    await db.$queryRaw`SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  assert.equal(owner?.marker, "ofistur:groups:local-only:v1");
  fixture = await seed();
  transport = await runProxy();
  server = await prepareServer();
  const { base, drops, writes } = transport;
  const token = await new SignJWT({
    id_user: fixture.id_user,
    id_agency: fixture.id_agency,
    role: fixtureRole,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(env.JWT_SECRET));
  const cookie = `token=${token}`;
  const reportWrite = (pathname, occurrence) =>
    until(
      () => writes.filter((entry) => entry.pathname === pathname)[occurrence],
      pathname,
    );
  console.log("Artefactos de prueba:", workspace);
  await until(
    async () => {
      if (server.exitCode !== null)
        throw new Error(`Next salió: ${server.exitCode}`);
      try {
        return (
          (
            await fetch(`${upstream}/api/auth/session`, {
              signal: AbortSignal.timeout(2500),
            })
          ).status < 500
        );
      } catch {
        return false;
      }
    },
    "inicio de Next local",
    90_000,
  );

  for (const [group, selection] of invoicesOnly
    ? []
    : [
        [fixture.groups[1], "passengerIds"],
        [fixture.groups[2], "paymentIds"],
      ]) {
    const route = `/api/groups/${group.id}/bulk/collect`;
    const payload = {
      [selection]: [
        selection === "passengerIds" ? group.passenger : group.installment,
      ],
      issue_date: today,
      request_key: randomUUID(),
      payment_method_id: fixture.method.id_method,
      account_id: fixture.account.id_account,
    };
    const send = () =>
      fetch(base + route, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    drops.add(route);
    await assert.rejects(
      async () => (await send()).arrayBuffer(),
      (error) =>
        ["UND_ERR_SOCKET", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH"].includes(
          error.cause?.code,
        ),
    );
    const committed = await reportWrite(route, 0);
    assert.equal(committed.dropped, true);
    const id = await presentReceipt(group, fixture);
    assert.equal(committed.body.buckets[0].receipt_id, id);
    const lookup = await fetch(
      `${base}${route}?request_key=${payload.request_key}`,
      { headers: { cookie } },
    );
    assert.equal(lookup.status, 200);
    assert.deepEqual(await lookup.json(), committed.body);
    const retry = await send();
    assert.equal(retry.status, 200);
    assert.deepEqual(await retry.json(), committed.body);
    assert.equal(await presentReceipt(group, fixture), id);
    console.log("HTTP lote", selection, {
      receipt: id,
      amount: group.amount,
      ...(await browserBalance(base, cookie, group, group.amount)),
    });
  }

  if (invoicesOnly) {
    await testInvoiceIssuance({
      base,
      drops,
      writes,
      reportWrite,
      cookie,
      pdfs: transport.pdfs,
    });
  } else if (!process.argv.includes("--http-only")) {
    browser = await puppeteer.launch({
      ...(process.env.OFISTUR_GROUPS_CHROME
        ? { executablePath: process.env.OFISTUR_GROUPS_CHROME }
        : {}),
      headless: true,
      pipe: true,
      protocolTimeout: 60_000,
      args: [
        "--disable-background-networking",
        "--no-first-run",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      ],
    });
    const context = await browser.createBrowserContext();
    await context.setCookie({ name: "token", value: token, url: base });
    page = await context.newPage();
    page.on("pageerror", (error) => console.error("Chrome:", error.stack));
    page.on("console", (message) => {
      if (message.type() === "error") console.error("Console:", message.text());
    });
    page.setDefaultTimeout(45_000);
    await page.setViewport({ width: 1440, height: 1050 });
    await page.emulateTimezone("America/Argentina/Buenos_Aires");
    await page.setRequestInterception(true);
    page.on(
      "request",
      (outgoing) =>
        void (outgoing.url().startsWith(`${base}/`) ||
        outgoing.url().startsWith("data:")
          ? outgoing.continue()
          : outgoing.abort()),
    );
    const failedRequests = [];
    page.on("requestfailed", (outgoing) => failedRequests.push(outgoing.url()));
    const [group] = fixture.groups;
    const groupPath = `/groups/${group.id}`;
    const receiptsPath = `/api${groupPath}/finance/receipts`;
    const notePath = `/api${groupPath}/finance/credit-notes`;
    const open = async (tab, selector) => {
      const options = { waitUntil: "domcontentloaded", timeout: 90_000 };
      if (new URL(page.url()).pathname === groupPath)
        await page.reload(options);
      else await page.goto(base + groupPath, options);
      await button(page, "button span, button", tab);
      await page.waitForSelector(selector, { visible: true });
    };
    if (!process.argv.includes("--fiscal-only")) {
      await open("Cobros", "#panel-cobros");
      await button(page, "#panel-cobros button p", "Agregar recibo");
      const amount = await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("#panel-cobros form label"))
          .find((label) => label.textContent.trim() === "Importe")
          ?.parentElement.querySelector("input"),
      );
      await amount.asElement().type(String(group.amount));
      const pick = async (option, label) => {
        const handle = await page.waitForFunction(
          (text) =>
            Array.from(
              document.querySelectorAll("#panel-cobros form select"),
            ).find((select) =>
              Array.from(select.options).some(
                (element) => element.textContent.trim() === text,
              ),
            ),
          {},
          label,
        );
        await handle.asElement().select(String(option));
      };
      await pick(fixture.method.id_method, fixture.method.name);
      await pick(fixture.account.id_account, fixture.account.name);
      await pick("USD", "USD — Dólar estadounidense");
      await page.locator("#panel-cobros input#amount_words").fill("CUARENTA");
      drops.add(receiptsPath);
      await button(
        page,
        "#panel-cobros form button[type=submit]",
        "Crear Recibo",
      );
      const receiptCommit = await reportWrite(receiptsPath, 0);
      assert.equal(
        receiptCommit.dropped,
        true,
        JSON.stringify(receiptCommit.body),
      );
      await until(
        () => failedRequests.includes(base + receiptsPath),
        "fallo de red del recibo en Chrome",
      );
      const receiptId = await presentReceipt(group, fixture);
      assert.equal(receiptCommit.body.receipt.id_receipt, receiptId);
      await open("Cobros", "#panel-cobros");
      const receiptPdfUrl = await recoverReceipt(
        page,
        base,
        receiptsPath,
        receiptCommit.payload.request_key,
        receiptId,
      );
      assert.equal(
        writes.filter((entry) => entry.pathname === receiptsPath).length,
        1,
      );
      assert.equal(await presentReceipt(group, fixture), receiptId);
      const receiptPdf = await fetch(receiptPdfUrl, { headers: { cookie } });
      assert.equal(receiptPdf.status, 200);
      const pdfBytes = Buffer.from(await receiptPdf.arrayBuffer());
      assert.equal(pdfBytes.subarray(0, 5).toString(), "%PDF-");
      await writeFile(path.join(workspace, "receipt.pdf"), pdfBytes);
      await page.screenshot({
        path: path.join(workspace, "receipt.png"),
        fullPage: true,
      });
      console.log("Navegador recibo", {
        receipt: receiptId,
        amount: group.amount,
        ...(await browserBalance(base, cookie, group, group.amount)),
      });
    }

    await open("Facturación", '[aria-controls="credit-note-form-body"]');
    await page.click('[aria-controls="credit-note-form-body"]');
    await page.waitForSelector(
      `[title="Factura ID ${fixture.invoice.id_invoice}"]`,
      { visible: true },
    );
    await page.click(`[title="Factura ID ${fixture.invoice.id_invoice}"]`);
    await page.select("#tipoNota", "8");
    await page.locator("#invoiceDate").fill(today);
    await button(
      page,
      "#credit-note-form-body button[type=submit]",
      "Crear nota",
    );
    const ambiguous = await reportWrite(notePath, 0);
    assert.ok(ambiguous.status >= 400, JSON.stringify(ambiguous.body));
    assert.equal(
      await db.creditNote.count({ where: { id_agency: fixture.id_agency } }),
      0,
    );
    await open("Facturación", "#panel-facturacion");
    await recoverNote(page);
    const uncertain = await reportWrite(notePath, 1);
    assert.ok(uncertain.status >= 400, JSON.stringify(uncertain.body));
    assert.equal(
      await db.creditNote.count({ where: { id_agency: fixture.id_agency } }),
      0,
    );
    drops.add(notePath);
    await recoverNote(page);
    const noteCommit = await reportWrite(notePath, 2);
    assert.equal(noteCommit.dropped, true);
    await until(
      () => failedRequests.includes(base + notePath),
      "fallo de red de la nota en Chrome",
    );
    const note = await db.creditNote.findFirstOrThrow({
      where: { id_agency: fixture.id_agency },
      include: { items: true },
    });
    assert.equal(
      noteCommit.body.creditNote.id_credit_note,
      note.id_credit_note,
    );
    assert.equal(note.payloadAfip.CAE, "99990000001234");
    assert.equal(note.total_amount, 121);
    assert.deepEqual(
      note.items.map((item) => [item.sale_price, item.tax_21]),
      [[121, 21]],
    );
    await open("Facturación", "#panel-facturacion");
    await recoverNote(page);
    const noteReplay = await reportWrite(notePath, 3);
    assert.deepEqual(noteReplay.payload, ambiguous.payload);
    assert.deepEqual(noteReplay.body, noteCommit.body);
    assert.equal(
      await db.creditNote.count({ where: { id_agency: fixture.id_agency } }),
      1,
    );
    const pdfPath = `/api/credit-notes/${noteCommit.body.creditNote.public_id}/pdf`;
    const confirmedPdf = await page.waitForSelector(
      `#panel-facturacion a[href="${pdfPath}"]`,
      { visible: true },
    );
    assert.equal(
      await confirmedPdf.evaluate((element) => element.textContent.trim()),
      "Ver PDF de la nota de crédito confirmada",
    );
    const [pdf] = await Promise.all([
      page.waitForResponse((response) => response.url() === base + pdfPath),
      page
        .locator('[aria-label="Descargar PDF de la nota de crédito"]')
        .click(),
    ]);
    assert.equal(pdf.status(), 200);
    const pdfBytes = await until(() => responsePdfs.get(pdfPath), "PDF de la nota");
    assert.equal(pdfBytes.subarray(0, 5).toString(), "%PDF-");
    await writeFile(path.join(workspace, "credit-note.pdf"), pdfBytes);
    const trace = (await readFile(fiscalTraceFile, "utf8"))
      .trim()
      .split("\n")
      .map(JSON.parse);
    assert.deepEqual(
      trace
        .filter((entry) => entry.operation === "issue")
        .map(({ point, type, number }) => [point, type, number]),
      [[1, 8, 1]],
    );
    assert.deepEqual(
      trace
        .filter((entry) => entry.operation === "consult")
        .map(({ point, type, number }) => [point, type, number]),
      [
        [1, 8, 1],
        [1, 8, 1],
        [1, 8, 1],
      ],
    );
    await page.screenshot({
      path: path.join(workspace, "credit-note.png"),
      fullPage: true,
    });
    console.log("Navegador nota", {
      note: note.id_credit_note,
      cae: note.payloadAfip.CAE,
      items: note.items.length,
      total: note.total_amount,
      pdf: pdfPath,
    });
    await testBookingPrice(page, base, fixture);
  }
} catch (error) {
  if (page) {
    await page
      .screenshot({ path: path.join(workspace, "failure.png"), fullPage: true })
      .catch(() => {});
    console.error(
      (
        await page.evaluate(() => document.body.innerText).catch(() => "")
      ).slice(-3000),
    );
  }
  throw error;
} finally {
  if (browser) await browser.close();
  if (transport) {
    transport.proxy.closeAllConnections();
    transport.proxy.close();
  }
  if (server?.exitCode === null) server.kill();
  if (fixture) {
    await db.$transaction(async (tx) => {
      const where = { id_agency: fixture.id_agency };
      const agency = await tx.agency.findUniqueOrThrow({ where });
      assert.equal(agency.name, fixtureMarker);
      await tx.creditNote.deleteMany({ where });
      await tx.invoiceIssuanceAttempt.deleteMany({ where });
      await tx.invoice.deleteMany({ where });
      await tx.travelGroupInvoice.deleteMany({ where });
      await tx.travelGroupClientPayment.deleteMany({ where });
      await tx.travelGroupReceipt.deleteMany({ where });
      await tx.booking.deleteMany({ where });
      await tx.travelGroup.deleteMany({ where });
      await tx.agency.delete({ where });
      if (fixture.foreignUser) {
        const foreignWhere = { id_agency: fixture.foreignUser.id_agency };
        assert.equal(
          (await tx.agency.findUniqueOrThrow({ where: foreignWhere })).name,
          fixture.foreignMarker,
        );
        await tx.agency.delete({ where: foreignWhere });
      }
    });
  }
  await db.$disconnect();
}
