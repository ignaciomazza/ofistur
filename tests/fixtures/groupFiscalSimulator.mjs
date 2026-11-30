import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { decodeJwt } from "jose";

const vouchers = new Map();
const calls = [];
const salesPoint = 1;
const simulatedCae = "99990000001234";
const simulatedCuit = process.env.OFISTUR_TEST_FISCAL_CUIT || "20000000001";
const voucherFile = process.env.OFISTUR_TEST_FISCAL_VOUCHERS;
let lostAuthorization =
  process.env.OFISTUR_TEST_FISCAL_LOST_AUTHORIZATION === "1";
let consultationsToInterrupt = lostAuthorization ? 1 : 0;
let unavailableConsultations = 0;
let interruptedSubmission = false;
let mismatchedAssociation = false;

function trace(call) {
  calls.push(call);
  const filename = process.env.OFISTUR_TEST_FISCAL_TRACE;
  if (filename) appendFileSync(filename, `${JSON.stringify(call)}\n`);
}

function readVouchers() {
  if (!voucherFile) return vouchers;
  try {
    return new Map(JSON.parse(readFileSync(voucherFile, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return new Map();
  }
}

export function resetFiscalSimulator() {
  vouchers.clear();
  if (voucherFile) writeFileSync(voucherFile, "[]");
  calls.length = 0;
  lostAuthorization = false;
  consultationsToInterrupt = 0;
  unavailableConsultations = 0;
  interruptedSubmission = false;
  mismatchedAssociation = false;
}

export function loseNextAuthorization(consultations = 0) {
  lostAuthorization = true;
  consultationsToInterrupt = consultations;
}

export function interruptNextSubmission() {
  interruptedSubmission = true;
}
export function mismatchNextAssociation() {
  mismatchedAssociation = true;
}

export function fiscalTrace() {
  return structuredClone(calls);
}

const ElectronicBilling = {
  async getServerStatus() {
    return { AppServer: "OK", DbServer: "OK", AuthServer: "OK" };
  },
  async getSalesPoints() {
    return [{ Nro: salesPoint }];
  },
  async getLastVoucher(point, type) {
    trace({ operation: "last", point, type });
    return Math.max(
      0,
      ...[...readVouchers().values()]
        .filter(
          (voucher) => voucher.PtoVta === point && voucher.CbteTipo === type,
        )
        .map((voucher) => voucher.CbteDesde),
    );
  },
  async createVoucher(payload) {
    const { PtoVta: point, CbteTipo: type, CbteDesde: number } = payload;
    trace({ operation: "issue", point, type, number, payload });
    if (interruptedSubmission) {
      interruptedSubmission = false;
      throw new Error(
        "Envío interrumpido antes de autorizar en el proveedor simulado",
      );
    }
    const identity = `${point}/${type}/${number}`;
    const registered = readVouchers();
    if (registered.has(identity))
      throw new Error("Comprobante simulado duplicado");
    const authorization = { CAE: simulatedCae, CAEFchVto: "20990101" };
    registered.set(identity, { ...structuredClone(payload), ...authorization });
    if (voucherFile)
      writeFileSync(voucherFile, JSON.stringify([...registered]));
    if (lostAuthorization) {
      lostAuthorization = false;
      unavailableConsultations = consultationsToInterrupt;
      throw new Error("El proveedor simulado autorizó y perdió la respuesta");
    }
    return authorization;
  },
  async getVoucherInfo(number, point, type) {
    trace({ operation: "consult", point, type, number });
    if (unavailableConsultations > 0) {
      unavailableConsultations -= 1;
      throw new Error(
        "Consulta temporalmente indisponible en proveedor simulado",
      );
    }
    const voucher = readVouchers().get(`${point}/${type}/${number}`);
    if (!voucher) return null;
    const { CAE, CAEFchVto, ...payload } = voucher;
    if (mismatchedAssociation) {
      mismatchedAssociation = false;
      payload.CbtesAsoc = [
        { ...payload.CbtesAsoc[0], Nro: payload.CbtesAsoc[0].Nro + 1 },
      ];
    }
    return {
      ...payload,
      CodAutorizacion: CAE,
      FchVto: CAEFchVto,
      Resultado: "A",
    };
  },
  async executeRequest(method) {
    if (method !== "FEParamGetCotizacion") {
      throw new Error(`Operación fiscal no simulada: ${method}`);
    }
    return { ResultGet: { MonCotiz: "1" } };
  },
};

export async function getAfipFromRequest() {
  return { ElectronicBilling };
}

export const getAfipForAgency = getAfipFromRequest;
export async function getAgencyIdFromRequest(req) {
  const agency = Number(decodeJwt(req.cookies.token).id_agency);
  if (!Number.isInteger(agency) || agency <= 0)
    throw new Error("Agencia de prueba inválida");
  return agency;
}
export async function getAfipIssuanceSession() {
  const issuer = { cuit: simulatedCuit, environment: "testing" };
  async function submit(voucher, reject = false) {
    const { PtoVta: point, CbteTipo: type, CbteDesde: number } = voucher;
    const outcome = reject ? "R" : "A";
    let details;
    if (reject) {
      trace({ operation: "issue", point, type, number, payload: voucher });
      details = {
        CAE: "",
        CAEFchVto: "",
        Observaciones: {
          Obs: [{ Code: 10016, Msg: "Rechazo fiscal simulado QA" }],
        },
      };
    } else {
      details = await ElectronicBilling.createVoucher(voucher);
    }
    return {
      FECAESolicitarResult: {
        FeCabResp: {
          Cuit: issuer.cuit,
          CantReg: 1,
          PtoVta: point,
          CbteTipo: type,
          Resultado: outcome,
          Reproceso: "N",
        },
        FeDetResp: {
          FECAEDetResponse: [
            {
              ...details,
              Concepto: voucher.Concepto,
              DocTipo: voucher.DocTipo,
              DocNro: voucher.DocNro,
              CbteDesde: number,
              CbteHasta: voucher.CbteHasta,
              CbteFch: voucher.CbteFch,
              Resultado: outcome,
            },
          ],
        },
      },
    };
  }
  return {
    client: { ElectronicBilling },
    issuer,
    submitCreditNote: (voucher) => submit(voucher),
    submitInvoice: (voucher) =>
      submit(
        voucher,
        String(voucher.DocNro) === process.env.OFISTUR_TEST_FISCAL_REJECT_DOC,
      ),
  };
}
export async function getAgencyCUITFromRequest() {
  return Number(simulatedCuit);
}
export const getAgencyCUITForAgency = getAgencyCUITFromRequest;
export function invalidateAfipCache() {}
