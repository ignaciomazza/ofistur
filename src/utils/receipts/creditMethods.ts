export const VIRTUAL_OPERATOR_CREDIT_METHOD_ID = 999_000_000;
export const VIRTUAL_CLIENT_CREDIT_METHOD_ID = 999_000_001;

export const normalizeMethodName = (value: string) =>
  String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();

const OPERATOR_CREDIT_METHOD_ALIASES = new Set([
  "credito operador",
  "credito/corriente operador",
  "cuenta corriente operador",
]);

export const isOperatorCreditMethodName = (value: string) =>
  OPERATOR_CREDIT_METHOD_ALIASES.has(normalizeMethodName(value));

const CLIENT_CREDIT_METHOD_ALIASES = new Set([
  "credito cliente",
  "credito/corriente cliente",
  "cuenta corriente cliente",
  "credito pax",
  "credito/corriente pax",
  "cuenta corriente pax",
]);

export const isClientCreditMethodName = (value: string) =>
  CLIENT_CREDIT_METHOD_ALIASES.has(normalizeMethodName(value));

export type CreditAccountOption = {
  id_credit_account: number;
  name: string;
  currency: string;
  balance?: number;
};

// Cada línea puede tener su propia moneda aunque pertenezca al mismo recibo.
export function creditAccountQuery(line: {
  client_id: number | null;
  operator_id: number | null;
  payment_currency: string;
}) {
  if (
    !line.payment_currency ||
    (!line.client_id && !line.operator_id) ||
    (line.client_id && line.operator_id)
  )
    return "";
  const query = new URLSearchParams({
    [line.client_id ? "client_id" : "operator_id"]: String(
      line.client_id || line.operator_id,
    ),
    currency: line.payment_currency.trim().toUpperCase(),
    enabled: "true",
    take: "100",
  });
  return query.toString();
}

export function accountsForQuery(
  query: string,
  items: unknown[],
): CreditAccountOption[] {
  const params = new URLSearchParams(query);
  const field = params.has("client_id") ? "client_id" : "operator_id";
  const holder = Number(params.get(field));
  const currency = params.get("currency");
  if (!holder || !currency) return [];
  return items.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const row = raw as Record<string, unknown>;
    const id = Number(row.id_credit_account);
    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      row.enabled === false ||
      Number(row[field]) !== holder ||
      String(row.currency).toUpperCase() !== currency
    )
      return [];
    return [
      {
        id_credit_account: id,
        currency,
        name: String(row.name || "").trim() || "Cuenta N° " + id,
        balance:
          row.balance != null && Number.isFinite(Number(row.balance))
            ? Number(row.balance)
            : undefined,
      },
    ];
  });
}
