import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/lib/arcaSecrets";
import { getAfipIssuanceSession } from "@/services/afip/afipConfig";

const fixture = vi.hoisted(() => ({
  config: vi.fn(),
  agency: vi.fn(),
  construct: vi.fn(),
  request: vi.fn(),
  authorization: vi.fn(),
  certificateSubject: vi.fn(),
  keyMatches: vi.fn(),
}));

vi.mock("crypto", async (load) => {
  const original = await load<typeof import("crypto")>();
  return {
    ...original,
    default: {
      ...original,
      X509Certificate: class {
        subject = fixture.certificateSubject();
        checkPrivateKey = fixture.keyMatches;
      },
      createPrivateKey: vi.fn(() => ({})),
    },
  };
});
vi.mock("@/lib/prisma", () => ({
  default: { agencyArcaConfig: { findUnique: fixture.config }, agency: { findUnique: fixture.agency } },
}));
vi.mock("@afipsdk/afip.js", () => ({
  default: class {
    constructor(options: unknown) { fixture.construct(options); }
    ElectronicBilling = { WSDL: "wsfe-prod", URL: "prod", WSDL_TEST: "wsfe-test", URL_TEST: "test" };
    WebService() { return { executeRequest: fixture.request, getTokenAuthorization: fixture.authorization }; }
  },
}));

const options = { strictAgencyCredentials: true };
const envKey = Buffer.alloc(32, 1).toString("base64");
const certificate = "certificado sintético";
const key = "clave sintética";

describe("invoice ARCA configuration is isolated to its issuing agency", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("AFIP_SDK_ACCESS_TOKEN", "test-only-token");
    vi.stubEnv("ARCA_SECRETS_KEY", envKey);
    vi.stubEnv("AFIP_SECRET_KEY", envKey);
    vi.stubEnv("AFIP_ENV", "testing");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("AFIP_GLOBAL_ISSUER_CUIT", "");
    fixture.certificateSubject.mockReturnValue("serialNumber=CUIT 20-00000000-9");
    fixture.keyMatches.mockReturnValue(true);
    fixture.config.mockResolvedValue(null);
    fixture.agency.mockResolvedValue({ tax_id: "20000000002" });
    fixture.authorization.mockResolvedValue({ token: "sintético", sign: "sintético" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("binds the WSFE payload and production client to this agency's configured tax identity", async () => {
    fixture.config.mockResolvedValue({
      status: "connected",
      taxIdRepresentado: "20-00000000-1",
      certEncrypted: encryptSecret(certificate),
      keyEncrypted: encryptSecret(key),
    });
    const session = await getAfipIssuanceSession(52, options);
    expect(session.issuer).toEqual({ cuit: "20000000001", environment: "production" });
    expect(fixture.construct).toHaveBeenCalledTimes(1);
    expect(fixture.construct).toHaveBeenCalledWith(expect.objectContaining({
      CUIT: 20000000001, cert: certificate, key, production: true,
    }));
    const voucher = { CantReg: 1, PtoVta: 3, CbteTipo: 6, CbteDesde: 121, CbteHasta: 121 };
    await session.submitInvoice?.(voucher);
    expect(fixture.request).toHaveBeenCalledWith("FECAESolicitar", {
      Auth: { Cuit: 20000000001, Token: "sintético", Sign: "sintético" },
      FeCAEReq: {
        FeCabReq: { CantReg: 1, PtoVta: 3, CbteTipo: 6 },
        FeDetReq: { FECAEDetRequest: { CbteDesde: 121, CbteHasta: 121 } },
      },
    });
    expect(fixture.agency).not.toHaveBeenCalled();
  });

  it("rejects global credentials without an agency-owned cert/key", async () => {
    vi.stubEnv("AFIP_CERT_BASE64", Buffer.from(certificate).toString("base64"));
    vi.stubEnv("AFIP_KEY_BASE64", Buffer.from(key).toString("base64"));
    await expect(getAfipIssuanceSession(52, options)).rejects.toThrow("Faltan cert/key");
    expect(fixture.construct).not.toHaveBeenCalled();
    expect(fixture.request).not.toHaveBeenCalled();
  });

  it("accepts a full global pair only when the certificate or a configured delegation matches the issuer", async () => {
    vi.stubEnv("AFIP_CERT_BASE64", Buffer.from(certificate).toString("base64"));
    vi.stubEnv("AFIP_KEY_BASE64", Buffer.from(key).toString("base64"));
    fixture.certificateSubject.mockReturnValue("CN=Sintético\nserialNumber=CUIT 20-00000000-2");
    expect((await getAfipIssuanceSession(52, options)).issuer.cuit).toBe("20000000002");
    fixture.certificateSubject.mockReturnValue("serialNumber=CUIT 20-00000000-9");
    vi.stubEnv("AFIP_GLOBAL_ISSUER_CUIT", "20000000002");
    expect((await getAfipIssuanceSession(52, options)).issuer.cuit).toBe("20000000002");
    fixture.keyMatches.mockReturnValue(false);
    await expect(getAfipIssuanceSession(52, options)).rejects.toThrow("Faltan cert/key");
    fixture.agency.mockResolvedValue({
      tax_id: "20000000002",
      afip_cert_base64: encryptSecret(Buffer.from(certificate).toString("base64")),
    });
    await expect(getAfipIssuanceSession(52, options)).rejects.toThrow("incompleto");
  });

  it("preserves the pre-existing fallback only for ordinary reservation invoices", async () => {
    vi.stubEnv("AFIP_CERT_BASE64", Buffer.from(certificate).toString("base64"));
    vi.stubEnv("AFIP_KEY_BASE64", Buffer.from(key).toString("base64"));
    expect((await getAfipIssuanceSession(52)).issuer).toEqual({
      cuit: "20000000002", environment: "testing",
    });
    expect(fixture.construct).toHaveBeenCalledWith(expect.objectContaining({
      cert: certificate, key, production: false,
    }));
  });

  it("preserves agency-owned legacy credentials in an explicit testing environment and blocks them in production", async () => {
    fixture.agency.mockResolvedValue({
      tax_id: "20000000002",
      afip_cert_base64: encryptSecret(Buffer.from(certificate).toString("base64")),
      afip_key_base64: encryptSecret(Buffer.from(key).toString("base64")),
    });
    expect((await getAfipIssuanceSession(52, options)).issuer).toEqual({
      cuit: "20000000002", environment: "testing",
    });
    vi.stubEnv("VERCEL_ENV", "production");
    await expect(getAfipIssuanceSession(52, options)).rejects.toThrow("producción");
    expect(fixture.construct).toHaveBeenCalledTimes(1);
  });
});
