// src/services/invoices/InvoiceDocument.tsx
import React from "react";
import path from "path";
import {
  Document,
  Page,
  View,
  Text,
  Image,
  StyleSheet,
  Font,
} from "@react-pdf/renderer";
import { formatDateOnlyInBuenosAires } from "@/lib/buenosAiresDate";

/** ====== Tipado del voucher (AFIP + campos enriquecidos) ====== */
export interface VoucherData {
  CbteTipo: number;
  PtoVta: number;
  CbteDesde: number;
  CbteFch: string | number | Date;

  ImpTotal: number;
  ImpNeto: number;
  ImpIVA: number;
  ImpTotConc?: number;
  ImpOpEx?: number;
  ImpOtrosTributos?: number;
  MonId?: string;
  MonCotiz?: number;

  CAE: string;
  CAEFchVto: string;

  DocNro: number;

  /** Receptor (pax) */
  recipient?: string;
  recipientAddress?: string;
  recipientCondIVA?: string;

  /** Emisor (agencia) */
  emitterName: string;
  emitterLegalName: string;
  emitterTaxId?: string;
  emitterAddress?: string;
  emitterCondIVA?: string;
  emitterIIBB?: string;
  emitterActInicio?: string;

  /** Período del servicio (opcional) */
  departureDate?: string;
  returnDate?: string;

  /** IVA discriminado por alícuota */
  Iva?: Array<{ Id: number; BaseImp: number; Importe: number }>;

  /** Descripciones opcionales por alícuota */
  description21?: string[];
  description10_5?: string[];
  descriptionNonComputable?: string[];

  /** Items personalizados opcionales */
  customItems?: Array<{
    description: string;
    taxCategory: "21" | "10_5" | "EXEMPT";
    amount?: number;
  }>;
}

/* ====== Fuente (servidor) ====== */
Font.register({
  family: "Poppins",
  fonts: [
    {
      src: path.join(process.cwd(), "public/poppins/Poppins-Regular.ttf"),
      fontWeight: "normal",
    },
    {
      src: path.join(process.cwd(), "public/poppins/Poppins-Bold.ttf"),
      fontWeight: "bold",
    },
  ],
});

/* ====== Utils ====== */
/** 20250520 -> 20/05/2025 ; "YYYY-MM-DD"/Date/ISO -> BA legacy-safe */
const fmtDate = (raw: string | number | Date): string => {
  const s = raw?.toString();
  const normalized =
    /^\d{8}$/.test(s || "")
      ? `${s!.slice(0, 4)}-${s!.slice(4, 6)}-${s!.slice(6, 8)}`
      : raw;
  const formatted = formatDateOnlyInBuenosAires(normalized);
  return formatted === "-" ? String(s || "") : formatted;
};

const safeFmtCurrency = (value: number, curr: string): string => {
  let code = (curr || "").toUpperCase();
  if (code === "PES") code = "ARS";
  if (code === "DOL" || code === "U$S") code = "USD";
  try {
    if (code === "ARS" || code === "USD") {
      return new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: code,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value);
    }
  } catch {
    // ignore
  }
  return `${(value ?? 0).toFixed(2)} ${code || ""}`;
};

/* ====== Estilos ====== */
const styles = StyleSheet.create({
  page: {
    fontFamily: "Poppins",
    fontSize: 10,
    padding: 60,
    color: "#333",
  },
  headerBand: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 10,
    borderRadius: 6,
    marginBottom: 12,
  },
  logo: { height: 30 },
  invoiceType: {
    color: "#333",
    fontSize: 24,
    fontWeight: "bold",
    padding: "2px 10px 0px 12px",
    borderRadius: 4,
    borderWidth: 1,
    borderColor: "#333",
    alignItems: "center",
    justifyContent: "center",
  },
  invoiceTitle: {
    fontSize: 14,
    fontWeight: "bold",
    textAlign: "center",
    textTransform: "uppercase",
    marginBottom: 12,
    color: "#555",
  },
  infoTable: { marginBottom: 12 },
  infoRow: { flexDirection: "row", marginBottom: 4 },
  infoLabel: { width: "15%", fontWeight: "bold", color: "#555" },
  infoValue: { width: "20%" },
  parties: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  partyBox: {
    width: "48%",
    backgroundColor: "#fafafa",
    padding: 8,
    borderRadius: 4,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "bold",
    marginBottom: 6,
    textTransform: "uppercase",
    color: "#555",
  },
  table: {
    width: "100%",
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 4,
    overflow: "hidden",
    marginBottom: 12,
  },
  headerCell: {
    flexDirection: "row",
    backgroundColor: "#e8e8e8",
    borderBottomWidth: 1,
    borderColor: "#ccc",
  },
  row: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderColor: "#eee",
  },
  rowAlt: { backgroundColor: "#fcfcfc" },
  cellCode: { width: "10%", padding: 6, fontSize: 8 },
  cellDesc: { width: "40%", padding: 6, fontSize: 8 },
  cellNum: { width: "15%", padding: 6, textAlign: "right", fontSize: 8 },
  summary: {
    marginTop: 8,
    borderTopWidth: 1,
    borderColor: "#ccc",
    paddingTop: 6,
    alignItems: "flex-end",
  },
  authorization: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    columnGap: 12,
  },
  qr: { width: 120, height: 120 },
  footer: {
    position: "absolute",
    bottom: 30,
    left: 60,
    right: 60,
    fontSize: 8,
    textAlign: "center",
    color: "#777",
  },
});

/* ====== Componente ====== */
const InvoiceDocument: React.FC<{
  voucherData: VoucherData;
  currency: string;
  qrBase64?: string;
  /** Logo como base64 (vendrá de S3/Spaces o de /public como fallback) */
  logoBase64?: string;
  /** MIME del logo (image/png, image/jpeg, etc.). Si no se envía, se asume PNG. */
  logoMime?: string;
}> = ({ voucherData, currency, qrBase64, logoBase64, logoMime }) => {
  const {
    CbteTipo,
    PtoVta,
    CbteDesde,
    CbteFch,
    ImpTotal,
    ImpNeto,
    ImpIVA,
    ImpTotConc = 0,
    ImpOpEx = 0,
    ImpOtrosTributos = 0,
    MonId,
    MonCotiz,
    CAE,
    CAEFchVto,
    DocNro,
    recipient,
    recipientAddress,
    recipientCondIVA,
    emitterName,
    emitterLegalName,
    emitterTaxId,
    emitterAddress,
    emitterCondIVA,
    emitterIIBB,
    emitterActInicio,
    departureDate,
    returnDate,
    Iva = [],
    description21 = [],
    description10_5 = [],
    descriptionNonComputable = [],
    customItems = [],
  } = voucherData;

  const fechaEm = fmtDate(CbteFch);
  const caeVto = fmtDate(CAEFchVto);

  const customItemsWithAmount = customItems.filter(
    (item) => typeof item.amount === "number" && item.amount > 0,
  );

  const entry21 = Iva.find((entry) => entry.Id === 5);
  const entry10_5 = Iva.find((entry) => entry.Id === 4);
  const gravado21 = Number(entry21?.BaseImp ?? 0);
  const iva21 = Number(entry21?.Importe ?? 0);
  const gravado10_5 = Number(entry10_5?.BaseImp ?? 0);
  const iva10_5 = Number(entry10_5?.Importe ?? 0);
  const exentoNoGravadoLegacy = Iva.filter((entry) => entry.Id === 3).reduce(
    (sum, entry) => sum + Number(entry.BaseImp || 0),
    0,
  );
  const exentoNoGravado = Number(
    (
      Number(ImpTotConc || 0) +
      Number(ImpOpEx || 0) +
      Number(exentoNoGravadoLegacy || 0)
    ).toFixed(2),
  );
  const monedaComprobante = String(MonId || currency || "").toUpperCase() || "PES";
  const cotizacion = typeof MonCotiz === "number" && Number.isFinite(MonCotiz) ? MonCotiz : 1;

  // Ítems personalizados (si hay monto) o sintéticos por alícuota.
  const items =
    customItemsWithAmount.length > 0
      ? customItemsWithAmount.map((item) => {
          const amount = Number(item.amount ?? 0);
          return {
            code: "-",
            description: item.description,
            quantity: 1,
            unitPrice: amount,
            subtotal: amount,
          };
        })
      : [
          ...Iva.filter((entry) => entry.Id === 5 || entry.Id === 4).map((e) => {
            const rate = e.Id === 5 ? 21 : 10.5;
            const desc =
              rate === 21
                ? description21[0] || `IVA ${rate}%`
                : description10_5[0] || `IVA ${rate}%`;
            const amount = e.BaseImp + e.Importe;
            return {
              code: "-",
              description: desc,
              quantity: 1,
              unitPrice: amount,
              subtotal: amount,
            };
          }),
          ...(exentoNoGravado > 0
            ? [
                {
                  code: "-",
                  description:
                    descriptionNonComputable[0] || "Exento / No gravado",
                  quantity: 1,
                  unitPrice: exentoNoGravado,
                  subtotal: exentoNoGravado,
                },
              ]
            : []),
        ];

  const mime = logoMime || "image/png";
  const logoSrc = logoBase64 ? `data:${mime};base64,${logoBase64}` : undefined;

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {/* Cabecera */}
        <View style={styles.headerBand}>
          {logoSrc && (
            // eslint-disable-next-line jsx-a11y/alt-text
            <Image style={styles.logo} src={logoSrc} />
          )}
          <Text style={styles.invoiceType}>
            {CbteTipo === 1 ? "A" : CbteTipo === 6 ? "B" : String(CbteTipo)}
          </Text>
        </View>

        {/* Título */}
        <Text style={styles.invoiceTitle}>Comprobante Electrónico</Text>

        {/* Datos generales */}
        <View style={styles.infoTable}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Pto. Venta:</Text>
            <Text style={styles.infoValue}>{PtoVta}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>N°:</Text>
            <Text style={styles.infoValue}>{CbteDesde}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Emisión:</Text>
            <Text style={styles.infoValue}>{fechaEm}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Moneda:</Text>
            <Text style={styles.infoValue}>{monedaComprobante}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Tipo cambio:</Text>
            <Text style={styles.infoValue}>{cotizacion}</Text>
          </View>
          {(departureDate || returnDate) && (
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Período:</Text>
              <Text style={styles.infoRow}>
                {departureDate && fmtDate(departureDate)}
                {returnDate && ` al ${fmtDate(returnDate)}`}
              </Text>
            </View>
          )}
        </View>

        {/* Emisor y Receptor */}
        <View style={styles.parties}>
          <View style={styles.partyBox}>
            <Text style={styles.sectionTitle}>Emisor</Text>
            <Text>{emitterName}</Text>
            <Text>Razón social: {emitterLegalName}</Text>
            <Text>CUIT: {emitterTaxId}</Text>
            <Text>Domicilio: {emitterAddress}</Text>
            {emitterCondIVA && <Text>IVA: {emitterCondIVA}</Text>}
            {emitterIIBB && <Text>IIBB: {emitterIIBB}</Text>}
            {emitterActInicio && <Text>Inicio Act.: {emitterActInicio}</Text>}
          </View>
          <View style={styles.partyBox}>
            <Text style={styles.sectionTitle}>Receptor</Text>
            <Text>{recipient}</Text>
            <Text>DNI/CUIT: {DocNro}</Text>
            {recipientAddress && <Text>Domicilio: {recipientAddress}</Text>}
            {recipientCondIVA && <Text>IVA: {recipientCondIVA}</Text>}
          </View>
        </View>

        {/* Detalle (ítems sintéticos) */}
        <View style={styles.table}>
          <View style={styles.headerCell}>
            <Text style={styles.cellCode}>Código</Text>
            <Text style={styles.cellDesc}>Descripción</Text>
            <Text style={styles.cellNum}>Cant.</Text>
            <Text style={styles.cellNum}>Precio U.</Text>
            <Text style={styles.cellNum}>Subtotal</Text>
          </View>
          {items.map((it, i) => (
            <View
              key={i}
              style={i % 2 ? [styles.row, styles.rowAlt] : styles.row}
            >
              <Text style={styles.cellCode}>{it.code}</Text>
              <Text style={styles.cellDesc}>{it.description}</Text>
              <Text style={styles.cellNum}>{it.quantity}</Text>
              <Text style={styles.cellNum}>
                {safeFmtCurrency(it.unitPrice, currency)}
              </Text>
              <Text style={styles.cellNum}>
                {safeFmtCurrency(it.subtotal, currency)}
              </Text>
            </View>
          ))}
        </View>

        {/* Totales */}
        <View style={styles.summary}>
          <Text>Gravado 21%: {safeFmtCurrency(gravado21, currency)}</Text>
          <Text>IVA 21%: {safeFmtCurrency(iva21, currency)}</Text>
          <Text>Gravado 10,5%: {safeFmtCurrency(gravado10_5, currency)}</Text>
          <Text>IVA 10,5%: {safeFmtCurrency(iva10_5, currency)}</Text>
          <Text>
            Exento / No gravado: {safeFmtCurrency(exentoNoGravado, currency)}
          </Text>
          <Text>Neto gravado: {safeFmtCurrency(ImpNeto, currency)}</Text>
          <Text>IVA total: {safeFmtCurrency(ImpIVA, currency)}</Text>
          {ImpOtrosTributos !== undefined && (
            <Text>
              Otros Tributos: {safeFmtCurrency(ImpOtrosTributos, currency)}
            </Text>
          )}
          <Text style={{ fontWeight: "bold" }}>
            Total: {safeFmtCurrency(ImpTotal, currency)}
          </Text>
        </View>

        <View style={styles.authorization} wrap={false}>
          {qrBase64 && (
            // eslint-disable-next-line jsx-a11y/alt-text
            <Image style={styles.qr} src={qrBase64} />
          )}
          <View>
            <Text>CAE N°: {CAE}</Text>
            <Text>Vto. CAE: {caeVto}</Text>
          </View>
        </View>

        <Text style={styles.footer} fixed>
          Este comprobante es copia fiel de la factura electrónica.
        </Text>
      </Page>
    </Document>
  );
};

export default InvoiceDocument;
