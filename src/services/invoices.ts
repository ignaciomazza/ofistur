// src/services/invoices.ts
import prisma from "@/lib/prisma";
import type { NextApiRequest } from "next";
import { createVoucherService } from "@/services/afip/createVoucherService";
import {
  beginInvoiceSubmission,
  continuePreparedInvoice,
  failInvoiceAttempt,
  getInvoiceIssuanceSession,
  readInvoiceAttempt,
  recordAuthorizedInvoice,
  reservePreparedInvoice,
  type InvoiceAttemptResult,
  type InvoiceFiscalContext,
} from "@/services/invoiceAttemptProcessing";
import { refreshIssuerRegime } from "@/services/arca/regimeMonitor";
import {
  INVOICE_ATTEMPT_STATUS,
  buildInvoiceAttemptHash,
  claimInvoiceAttempt,
  ensureInvoiceAttempt,
  isInvoiceAttemptFresh,
  normalizeInvoiceRequestKey,
  reloadInvoiceAttempt,
} from "@/services/invoiceIssuanceAttempts";
import {
  splitManualTotalsByShares,
  type ManualTotalsInput,
} from "@/services/afip/manualTotals";
import type {
  Invoice,
  InvoiceItem,
  Prisma,
} from "@prisma/client";
import { toDateKeyInBuenosAiresLegacySafe } from "@/lib/buenosAiresDate";

export type InvoiceWithItems = Invoice & { InvoiceItem: InvoiceItem[] };

export async function listInvoices(
  bookingId: number,
): Promise<InvoiceWithItems[]> {
  return prisma.invoice.findMany({
    where: { bookingId_booking: bookingId },
    include: { InvoiceItem: true },
  });
}

export interface ServiceDetail {
  id_service: number;
  sale_price: number;
  taxableBase21: number;
  commission21: number;
  tax_21: number;
  vatOnCommission21: number;
  taxableBase10_5: number;
  commission10_5: number;
  tax_105: number;
  vatOnCommission10_5: number;
  taxableCardInterest: number;
  vatOnCardInterest: number;
  currency: string;
  description: string;
  nonComputable: number;
  exempt: number;
  departure_date: Date;
  return_date: Date;
}

type CustomItemTaxCategory = "21" | "10_5" | "EXEMPT";

interface InvoiceCustomItem {
  description: string;
  taxCategory: CustomItemTaxCategory;
  amount?: number;
}

interface PaxDataInput {
  clientId: number;
  dni?: string;
  cuit?: string;
  persistLookup?: boolean;
  first_name?: string;
  last_name?: string;
  company_name?: string;
  address?: string;
  locality?: string;
  postal_code?: string;
  commercial_address?: string;
}

export interface InvoiceRequestBody {
  bookingId: number;
  services: number[];
  clientIds: number[];
  clientShares?: number[];
  tipoFactura: number;
  exchangeRate?: number;
  description21?: string[];
  description10_5?: string[];
  descriptionNonComputable?: string[];
  paxData?: PaxDataInput[];
  customItems?: InvoiceCustomItem[];
  invoiceDate?: string;
  manualTotals?: ManualTotalsInput;
  idempotencyKey?: string;
}

/** Trusted, agency-scoped source resolved on the server, never accepted from request JSON. */
export interface GroupInvoiceSource {
  agencyId: number;
  groupId: number;
  passengerId: number;
  clientId: number;
  serviceDetails: ServiceDetail[];
  inventoryServiceIds: number[];
  inventoryTaxVerified?: boolean;
}

interface CreateResult {
  success: boolean;
  message?: string;
  invoices?: InvoiceWithItems[];
  complete?: boolean;
  plannedCount?: number;
  completedCount?: number;
  requestKey?: string;
  attemptStatus?: string;
  canStartAgain?: boolean;
}

const round2 = (value: number) => Number(value.toFixed(2));

async function checkIssuerForNewInvoice(agencyId: number) {
  await refreshIssuerRegime(agencyId);
  const issuer = await prisma.agencyArcaConfig.findUnique({
    where: { agencyId },
    select: {
      status: true,
      taxRegime: true,
      observedTaxRegime: true,
      taxRegimeCheckedAt: true,
      authorizedServices: true,
    },
  });
  if (issuer?.status === "disconnected" || issuer?.status === "error") {
    throw new Error("La conexión ARCA requiere atención. Reconectá antes de facturar.");
  }
  if (
    issuer?.authorizedServices.includes("ws_sr_constancia_inscripcion") &&
    (!issuer.taxRegimeCheckedAt || Date.now() - issuer.taxRegimeCheckedAt.getTime() >= 24 * 60 * 60 * 1000)
  ) {
    throw new Error("No pudimos verificar el régimen fiscal en ARCA. Reintentá antes de emitir.");
  }
  if (issuer?.taxRegime && issuer.observedTaxRegime && issuer.taxRegime !== issuer.observedTaxRegime) {
    throw new Error("ARCA informa un cambio de régimen fiscal. Reconectá antes de emitir nuevas facturas.");
  }
  if (issuer?.taxRegime === "mono") {
    throw new Error("Este CUIT es monotributista. La emisión de Factura C todavía no está disponible.");
  }
}

const SERVICE_SPLIT_KEYS: Array<keyof ServiceDetail> = [
  "sale_price",
  "taxableBase21",
  "commission21",
  "tax_21",
  "vatOnCommission21",
  "taxableBase10_5",
  "commission10_5",
  "tax_105",
  "vatOnCommission10_5",
  "taxableCardInterest",
  "vatOnCardInterest",
  "nonComputable",
  "exempt",
];

function normalizeShares(shares: number[]): number[] {
  if (!Array.isArray(shares) || shares.length === 0) return [1];
  const sanitized = shares.map((s) =>
    Number.isFinite(s) && s > 0 ? Number(s) : 0,
  );
  const sum = sanitized.reduce((acc, n) => acc + n, 0);
  if (sum <= 0) {
    const fallback = 1 / sanitized.length;
    return sanitized.map(() => fallback);
  }
  return sanitized.map((s) => s / sum);
}

function splitAmountByShares(value: number, shares: number[]): number[] {
  const normalized = normalizeShares(shares);
  if (normalized.length <= 1) return [round2(value)];
  const out = normalized.map((share) => round2(value * share));
  const sum = round2(out.reduce((acc, n) => acc + n, 0));
  const diff = round2(value - sum);
  if (Math.abs(diff) >= 0.01) {
    out[out.length - 1] = round2(out[out.length - 1] + diff);
  }
  return out;
}

function splitServiceDetailsByShares(
  source: ServiceDetail[],
  shares: number[],
): ServiceDetail[][] {
  const normalized = normalizeShares(shares);
  const out: ServiceDetail[][] = Array.from(
    { length: normalized.length },
    () => [],
  );

  source.forEach((svc) => {
    const chunksByKey = SERVICE_SPLIT_KEYS.reduce(
      (acc, key) => {
        acc[key] = splitAmountByShares(Number(svc[key] ?? 0), normalized);
        return acc;
      },
      {} as Record<keyof ServiceDetail, number[]>,
    );

    for (let idx = 0; idx < normalized.length; idx += 1) {
      const nextSvc: ServiceDetail = {
        ...svc,
        sale_price: chunksByKey.sale_price[idx] ?? 0,
        taxableBase21: chunksByKey.taxableBase21[idx] ?? 0,
        commission21: chunksByKey.commission21[idx] ?? 0,
        tax_21: chunksByKey.tax_21[idx] ?? 0,
        vatOnCommission21: chunksByKey.vatOnCommission21[idx] ?? 0,
        taxableBase10_5: chunksByKey.taxableBase10_5[idx] ?? 0,
        commission10_5: chunksByKey.commission10_5[idx] ?? 0,
        tax_105: chunksByKey.tax_105[idx] ?? 0,
        vatOnCommission10_5: chunksByKey.vatOnCommission10_5[idx] ?? 0,
        taxableCardInterest: chunksByKey.taxableCardInterest[idx] ?? 0,
        vatOnCardInterest: chunksByKey.vatOnCardInterest[idx] ?? 0,
        nonComputable: chunksByKey.nonComputable[idx] ?? 0,
        exempt: chunksByKey.exempt[idx] ?? 0,
      };
      out[idx].push(nextSvc);
    }
  });

  return out;
}

function splitCustomItemsByShares(
  items: InvoiceCustomItem[],
  shares: number[],
): InvoiceCustomItem[][] {
  const normalized = normalizeShares(shares);
  const out: InvoiceCustomItem[][] = Array.from(
    { length: normalized.length },
    () => [],
  );
  if (!items.length) return out;

  items.forEach((item) => {
    const cleanDescription = String(item.description ?? "").trim();
    if (!cleanDescription) return;

    const chunks =
      typeof item.amount === "number" && Number.isFinite(item.amount)
        ? splitAmountByShares(item.amount, normalized)
        : null;

    for (let idx = 0; idx < normalized.length; idx += 1) {
      const amount = chunks ? chunks[idx] : undefined;
      out[idx].push({
        description: cleanDescription,
        taxCategory: item.taxCategory,
        ...(typeof amount === "number" ? { amount } : {}),
      });
    }
  });

  return out;
}

function digits(value?: string | null): string {
  return String(value ?? "").replace(/\D/g, "");
}

function normalizeDni(value?: string | null): string | null {
  const d = digits(value);
  return d.length >= 7 && d.length <= 9 ? d : null;
}

function normalizeCuit(value?: string | null): string | null {
  const d = digits(value);
  return d.length === 11 ? d : null;
}

function displayRecipient(
  client: {
    first_name?: string | null;
    last_name?: string | null;
    company_name?: string | null;
  },
  pax?: PaxDataInput,
): string {
  const companyOverride = String(pax?.company_name ?? "").trim();
  if (companyOverride) return companyOverride;

  const company = String(client.company_name ?? "").trim();
  if (company) return company;

  const first = String(pax?.first_name ?? client.first_name ?? "").trim();
  const last = String(pax?.last_name ?? client.last_name ?? "").trim();
  const full = `${first} ${last}`.trim();
  return full || "Consumidor Final";
}

export async function createInvoices(
  req: NextApiRequest,
  data: InvoiceRequestBody,
  groupSource?: GroupInvoiceSource,
  expectedAgencyId?: number,
): Promise<CreateResult> {
  const {
    bookingId,
    services,
    clientIds,
    clientShares,
    tipoFactura,
    exchangeRate,
    description21 = [],
    description10_5 = [],
    descriptionNonComputable = [],
    paxData = [],
    customItems = [],
    invoiceDate,
    manualTotals,
    idempotencyKey,
  } = data;

  if (!clientIds.length) {
    return { success: false, message: "Debe haber al menos un pax." };
  }
  if (new Set(clientIds).size !== clientIds.length) {
    return {
      success: false,
      message:
        "No se puede facturar dos veces al mismo pax en una sola operación.",
    };
  }

  const requestKey = normalizeInvoiceRequestKey(idempotencyKey);

  const paxDataByClient = new Map<number, PaxDataInput>();
  paxData.forEach((p) => {
    if (!p?.clientId) return;
    paxDataByClient.set(p.clientId, p);
  });

  let shares: number[] = Array.from({ length: clientIds.length }, () => 1);
  if (Array.isArray(clientShares) && clientShares.length > 0) {
    if (clientShares.length !== clientIds.length) {
      return {
        success: false,
        message: "La distribución por pax no coincide con la cantidad de pax.",
      };
    }
    const hasInvalid = clientShares.some(
      (v) => !Number.isFinite(v) || Number(v) <= 0,
    );
    if (hasInvalid) {
      return {
        success: false,
        message: "La distribución por pax debe contener valores positivos.",
      };
    }
    shares = clientShares.map(Number);
  }
  shares = normalizeShares(shares);

  const booking = groupSource ? {id_agency:groupSource.agencyId} : await prisma.booking.findUnique({
    where: { id_booking: bookingId },
    include: { agency: true },
  });
  if (!booking || (expectedAgencyId != null && booking.id_agency !== expectedAgencyId)) {
    return { success: false, message: "Reserva no encontrada en esta agencia." };
  }

  if (groupSource && (clientIds.length !== 1 || clientIds[0] !== groupSource.clientId)) {
    return {success:false,message:"El receptor no corresponde al pasajero de la grupal."};
  }
  if (groupSource?.inventoryServiceIds.length && !manualTotals && !groupSource.inventoryTaxVerified) {
    return {success:false,message:"Completá los importes manuales y su desglose fiscal antes de emitir los servicios grupales."};
  }
  const rawServices = groupSource ? [] : await prisma.service.findMany({
    where: { id_service: { in: services }, booking_id: bookingId, id_agency:booking.id_agency },
  });
  const resolvedServiceCount = groupSource ? groupSource.serviceDetails.length : rawServices.length;
  if (resolvedServiceCount !== services.length) {
    return {
      success: false,
      message: "No se encontraron todos los servicios seleccionados.",
    };
  }
  const serviceDetails: ServiceDetail[] = groupSource?.serviceDetails ?? services.map((sid) => {
    const s = rawServices.find((r) => r.id_service === sid)!;
    return {
      id_service: s.id_service,
      sale_price: s.sale_price,
      taxableBase21: s.taxableBase21 ?? 0,
      commission21: s.commission21 ?? 0,
      tax_21: s.tax_21 ?? 0,
      vatOnCommission21: s.vatOnCommission21 ?? 0,
      taxableBase10_5: s.taxableBase10_5 ?? 0,
      commission10_5: s.commission10_5 ?? 0,
      tax_105: s.tax_105 ?? 0,
      vatOnCommission10_5: s.vatOnCommission10_5 ?? 0,
      taxableCardInterest: s.taxableCardInterest ?? 0,
      vatOnCardInterest: s.vatOnCardInterest ?? 0,
      currency: s.currency,
      description: s.description,
      nonComputable: s.nonComputable ?? 0,
      exempt: s.exempt ?? 0,
      departure_date: s.departure_date,
      return_date: s.return_date,
    };
  });

  const splitDetailsByClient = splitServiceDetailsByShares(
    serviceDetails,
    shares,
  );
  const mapCurrency = (m: string) =>
    m === "ARS" ? "PES" : m === "USD" ? "DOL" : m;

  const currencies = new Set(
    serviceDetails.map((svc) => String(svc.currency || "").toUpperCase()),
  );

  if (manualTotals && currencies.size > 1) {
    return {
      success: false,
      message:
        "Importes manuales solo disponibles cuando todos los servicios están en la misma moneda.",
    };
  }

  const invoicesResult: InvoiceWithItems[] = [];
  const invoiceResultIds = new Set<number>();
  const errorMessages = new Set<string>();
  const plannedCount = clientIds.length * currencies.size;

  const addInvoiceResult = (invoice: InvoiceWithItems) => {
    if (invoiceResultIds.has(invoice.id_invoice)) return;
    invoiceResultIds.add(invoice.id_invoice);
    invoicesResult.push(invoice);
  };

  const manualTotalsByClient = manualTotals
    ? splitManualTotalsByShares(manualTotals, shares)
    : undefined;
  const customItemsByClient = splitCustomItemsByShares(customItems, shares);

  let lastAttemptResult: InvoiceAttemptResult | undefined;
  let actualRequestKey = requestKey;

  for (let idx = 0; idx < clientIds.length; idx += 1) {
    const cid = clientIds[idx];
    let client = await prisma.client.findUnique({
      where: { id_client: cid },
    });
    if (!client || client.id_agency !== booking.id_agency) {
      errorMessages.add("No se encontró el pax seleccionado en esta agencia.");
      continue;
    }

    const pax = paxDataByClient.get(cid);
    const overrideDni = normalizeDni(pax?.dni);
    const overrideCuit = normalizeCuit(pax?.cuit);

    if (pax?.persistLookup) {
      const updateData: Prisma.ClientUpdateInput = {};
      const paxCompanyName = String(pax.company_name ?? "").trim();
      const paxFirstName = String(pax.first_name ?? "").trim();
      const paxLastName = String(pax.last_name ?? "").trim();
      const paxAddress = String(pax.address ?? "").trim();
      const paxLocality = String(pax.locality ?? "").trim();
      const paxPostalCode = String(pax.postal_code ?? "").trim();
      const paxCommercialAddress = String(pax.commercial_address ?? "").trim();

      if (overrideDni && !client.dni_number)
        updateData.dni_number = overrideDni;
      if (overrideCuit && !client.tax_id) updateData.tax_id = overrideCuit;
      if (paxCompanyName && !client.company_name) {
        updateData.company_name = paxCompanyName;
      }
      if (paxFirstName && !client.first_name) {
        updateData.first_name = paxFirstName;
      }
      if (paxLastName && !client.last_name) {
        updateData.last_name = paxLastName;
      }
      if (paxAddress && !client.address) {
        updateData.address = paxAddress;
      }
      if (paxLocality && !client.locality) {
        updateData.locality = paxLocality;
      }
      if (paxPostalCode && !client.postal_code) {
        updateData.postal_code = paxPostalCode;
      }
      if (paxCommercialAddress && !client.commercial_address) {
        updateData.commercial_address = paxCommercialAddress;
      }
      if (Object.keys(updateData).length) {
        client = await prisma.client.update({
          where: { id_client: cid },
          data: updateData,
        });
      }
    }

    const splitForClient = splitDetailsByClient[idx] ?? [];
    const grouped: Record<string, ServiceDetail[]> = {};
    splitForClient.forEach((svc) => {
      const cur = String(svc.currency || "").toUpperCase();
      grouped[cur] = grouped[cur] ?? [];
      grouped[cur].push(svc);
    });

    for (const m in grouped) {
      const svcs = grouped[m];
      const afipCurrency = mapCurrency(m);

      const isFactB = tipoFactura === 6;
      const docNumber = isFactB
        ? (normalizeDni(client.dni_number) ?? overrideDni)
        : (normalizeCuit(client.tax_id) ?? overrideCuit);
      const docType = isFactB ? 96 : 80;
      if (!docNumber) {
        errorMessages.add(
          isFactB
            ? "Falta DNI del pax para emitir Factura B."
            : "Falta CUIT del pax para emitir Factura A.",
        );
        continue;
      }

      const itemKey = groupSource ? `group-passenger:${groupSource.passengerId}` : `${idx}:${cid}:${afipCurrency}`;
      const fiscalFingerprint = {
        bookingId: groupSource ? null : bookingId,
        ...(groupSource ? {groupId:groupSource.groupId, passengerId:groupSource.passengerId} : {}),
        clientId: cid,
        tipoFactura,
        docType,
        docNumber,
        currency: afipCurrency,
        exchangeRate: exchangeRate ?? null,
        invoiceDate: invoiceDate ?? null,
        share: shares[idx],
        manualTotals: manualTotalsByClient?.[idx] ?? null,
        services: svcs.map((svc) => ({
          id_service: svc.id_service,
          sale_price: svc.sale_price,
          taxableBase21: svc.taxableBase21,
          commission21: svc.commission21,
          tax_21: svc.tax_21,
          vatOnCommission21: svc.vatOnCommission21,
          taxableBase10_5: svc.taxableBase10_5,
          commission10_5: svc.commission10_5,
          tax_105: svc.tax_105,
          vatOnCommission10_5: svc.vatOnCommission10_5,
          taxableCardInterest: svc.taxableCardInterest,
          vatOnCardInterest: svc.vatOnCardInterest,
          nonComputable: svc.nonComputable,
          exempt: svc.exempt,
          departure_date: svc.departure_date.toISOString(),
          return_date: svc.return_date.toISOString(),
        })),
      };
      const requestHash = buildInvoiceAttemptHash({
        ...fiscalFingerprint,
        itemKey,
        descriptions: {
          description21,
          description10_5,
          descriptionNonComputable,
        },
        customItems: customItemsByClient[idx] ?? [],
        services: svcs.map((svc) => ({
          ...svc,
          departure_date: svc.departure_date.toISOString(),
          return_date: svc.return_date.toISOString(),
        })),
      });
      const activeKey = buildInvoiceAttemptHash(fiscalFingerprint);

      const ensuredAttempt = await ensureInvoiceAttempt({
        agencyId: booking.id_agency,
        requestKey,
        itemKey,
        requestHash,
        activeKey,
        bookingId: groupSource ? null : bookingId,
        ...(groupSource ? {groupPassengerId:groupSource.passengerId} : {}),
        clientId: cid,
        currency: afipCurrency,
        voucherType: tipoFactura,
      });
      let attempt = ensuredAttempt.attempt;
      lastAttemptResult = readInvoiceAttempt(attempt);
      if (!ensuredAttempt.hashMatches) {
        errorMessages.add(
          "Los datos de esta facturación cambiaron después de iniciarla. Cerrá y volvé a abrir el formulario para comenzar una operación nueva.",
        );
        continue;
      }

      const invoiceContext = (): InvoiceFiscalContext => ({
          bookingId: groupSource ? null : bookingId,
          groupId: groupSource?.groupId,
          recipient: groupSource
            ? displayRecipient(tipoFactura === 6 ? { ...client, company_name: null } : client)
            : displayRecipient(client, pax),
          items: svcs.map((svc) => ({
            serviceId: groupSource?.inventoryServiceIds.includes(svc.id_service) ? null : svc.id_service,
            group_service_ref: groupSource ? svc.id_service : undefined,
            description: svc.description,
            sale_price: svc.sale_price,
            taxableBase21: svc.taxableBase21,
            commission21: svc.commission21,
            tax_21: svc.tax_21,
            vatOnCommission21: svc.vatOnCommission21,
            taxableBase10_5: svc.taxableBase10_5,
            commission10_5: svc.commission10_5,
            tax_105: svc.tax_105,
            vatOnCommission10_5: svc.vatOnCommission10_5,
            taxableCardInterest: svc.taxableCardInterest,
            vatOnCardInterest: svc.vatOnCardInterest,
          })),
          payload: {
            description21,
            description10_5,
            descriptionNonComputable,
            customItems: (customItemsByClient[idx] ?? []).map((item) => ({
              description: item.description,
              taxCategory: item.taxCategory,
              ...(typeof item.amount === "number" ? { amount: item.amount } : {}),
            })),
            distributionShare: shares[idx],
            ...(manualTotalsByClient ? { manualTotals: { ...manualTotalsByClient[idx] } } : {}),
            serviceDates: svcs.map((svc) => ({
              id_service: svc.id_service,
              from: toDateKeyInBuenosAiresLegacySafe(svc.departure_date) ?? "",
              to: toDateKeyInBuenosAiresLegacySafe(svc.return_date) ?? "",
            })),
          },
      });
      actualRequestKey = attempt.request_key;
      if (
        attempt.invoice_id ||
        ["AUTHORIZED", "PREPARED", "PROCESSING", "REVIEW_REQUIRED"].includes(attempt.status)
      ) {
        const legacyContext = !groupSource && !attempt.fiscal_context && attempt.status === "AUTHORIZED"
          ? invoiceContext()
          : undefined;
        lastAttemptResult = await continuePreparedInvoice(req, attempt, legacyContext);
        if (lastAttemptResult.invoice) addInvoiceResult(lastAttemptResult.invoice);
        else errorMessages.add(lastAttemptResult.message || "La emisión está pendiente de revisión.");
        continue;
      }

      if (attempt.status === INVOICE_ATTEMPT_STATUS.PREPARING) {
        if (isInvoiceAttemptFresh(attempt)) {
          lastAttemptResult = readInvoiceAttempt(attempt);
          errorMessages.add("La emisión todavía se está preparando. Recuperá el intento en unos segundos.");
          continue;
        }
        // No number was reserved, so taking over preparation cannot resubmit a voucher.
        const released = await prisma.invoiceIssuanceAttempt.updateMany({
          where: {
            id_invoice_issuance_attempt: attempt.id_invoice_issuance_attempt,
            status: "PREPARING",
            updated_at: attempt.updated_at,
          },
          data: { status: "PENDING" },
        });
        if (!released.count) {
          lastAttemptResult = readInvoiceAttempt(attempt);
          errorMessages.add("Otro proceso está preparando esta facturación.");
          continue;
        }
        attempt = await reloadInvoiceAttempt(attempt.id_invoice_issuance_attempt);
      }

      const id = attempt.id_invoice_issuance_attempt;
      if (!await claimInvoiceAttempt(id, attempt.updated_at)) {
        lastAttemptResult = { attemptStatus: "PROCESSING", canStartAgain: false };
        errorMessages.add("Otro proceso está atendiendo esta facturación. Recuperá el intento en unos segundos.");
        continue;
      }

      attempt = await reloadInvoiceAttempt(id);
      const claimedAt = attempt.updated_at;
      try {
        await checkIssuerForNewInvoice(booking.id_agency);
        const session = await getInvoiceIssuanceSession(booking.id_agency, Boolean(groupSource));
        const context = invoiceContext();
        const resp = await createVoucherService(
          req, tipoFactura, docNumber, docType, svcs, afipCurrency,
          exchangeRate, invoiceDate, manualTotalsByClient?.[idx],
          {
            agencyId: booking.id_agency,
            session,
            onPrepared: (voucher) => reservePreparedInvoice(id, claimedAt, session.issuer, voucher, context),
            onSubmitting: () => beginInvoiceSubmission(id),
          },
        );
        attempt = await reloadInvoiceAttempt(id);
        if (resp.success && resp.details && resp.qrBase64) {
          lastAttemptResult = await recordAuthorizedInvoice(attempt, resp.details, resp.qrBase64);
        } else if (resp.rejected || resp.occupiedBeforeSubmission ||
            (attempt.status === "PREPARING" && +attempt.updated_at === +claimedAt)) {
          const status = resp.rejected ? "PROCESSING" : resp.occupiedBeforeSubmission ? "PREPARED" : "PREPARING";
          const failed = await failInvoiceAttempt(attempt, resp.message, status);
          lastAttemptResult = failed
            ? { attemptStatus: "FAILED", canStartAgain: true, message: resp.message }
            : readInvoiceAttempt(await reloadInvoiceAttempt(id));
        } else {
          lastAttemptResult = { ...readInvoiceAttempt(attempt), message: resp.message };
        }
      } catch (error) {
        attempt = await reloadInvoiceAttempt(id);
        const message = error instanceof Error ? error.message : "No pudimos guardar el comprobante.";
        if (attempt.status === "PREPARING" && +attempt.updated_at === +claimedAt) {
          await failInvoiceAttempt(attempt, message, "PREPARING");
          lastAttemptResult = { attemptStatus: "FAILED", canStartAgain: true, message };
        } else {
          lastAttemptResult = {
            ...readInvoiceAttempt(attempt),
            message: "La emisión está pendiente. Recuperá el mismo intento para evitar duplicados.",
          };
        }
      }
      if (lastAttemptResult.invoice) addInvoiceResult(lastAttemptResult.invoice);
      else errorMessages.add(lastAttemptResult.message || "La emisión está pendiente.");

    }
  }

  const completedCount = invoicesResult.length;
  const complete = completedCount === plannedCount && errorMessages.size === 0;
  const firstError = Array.from(errorMessages).find(Boolean);

  if (!completedCount) {
    return {
      success: false,
      complete: false,
      plannedCount,
      completedCount,
      requestKey: actualRequestKey,
      attemptStatus: lastAttemptResult?.attemptStatus,
      canStartAgain: lastAttemptResult?.canStartAgain ?? true,
      message: firstError || "No se generó ninguna factura.",
    };
  }
  return {
    success: true,
    complete,
    plannedCount,
    completedCount,
    requestKey: actualRequestKey,
    attemptStatus: lastAttemptResult?.attemptStatus,
    canStartAgain: lastAttemptResult?.canStartAgain ?? false,
    message: complete
      ? undefined
      : `Se completaron ${completedCount} de ${plannedCount} facturas. ${firstError ?? "Reintentá la misma operación para continuar."}`,
    invoices: invoicesResult,
  };
}
