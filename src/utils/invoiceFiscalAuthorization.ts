export function getInvoiceCae(payload: unknown): string {
  const voucher = (
    payload as {
      voucherData?: { CAE?: unknown; Resultado?: unknown };
    } | null
  )?.voucherData;
  const raw = voucher?.CAE;
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  if (voucher?.Resultado != null && voucher.Resultado !== "A") return "";
  const cae = String(raw).trim();
  return /^\d{14}$/.test(cae) && !/^0+$/.test(cae) ? cae : "";
}
