import {
  calculateInventoryTax,
  type InventoryTaxInput,
} from "@/lib/groups/inventoryInvoiceTax";
import { normalizeCurrencyCode } from "@/lib/groups/currency";

export function inventoryTaxDraft(saved?: InventoryTaxInput | null) {
  return {
    enabled: !!saved,
    confirmed: !!saved,
    saved,
    commission: saved?.commission ?? "automatic",
    vat21: String(saved?.vat21 ?? ""),
    vat105: String(saved?.vat105 ?? ""),
    exempt: String(saved?.exempt ?? ""),
    other: String(saved?.other ?? ""),
  };
}

type Draft = ReturnType<typeof inventoryTaxDraft>;
type PriceDraft = {
  currency: string;
  total_qty: string;
  unit_cost: string; // The group form edits the whole supplier cost.
  sale_unit_price: string;
  sale_total_price: string;
  pricing_mode: "MANUAL" | "VENTA_TOTAL";
  tax: Draft;
};

function amount(raw: string) {
  const value = raw.trim();
  return /^\d+(?:[.,]\d{1,2})?$/.test(value)
    ? Number(value.replace(",", "."))
    : NaN;
}

export function previewInventoryTax(draft: PriceDraft) {
  const { tax } = draft;
  const quantity = Number(draft.total_qty);
  const total = amount(draft.sale_total_price);
  const sale =
    draft.pricing_mode === "VENTA_TOTAL"
      ? Number((total / quantity).toFixed(2))
      : amount(draft.sale_unit_price);
  if (
    draft.pricing_mode === "VENTA_TOTAL" &&
    Number((sale * quantity).toFixed(2)) !== total
  )
    return {
      error:
        "La venta total no se reparte en cupos iguales a dos decimales. Revisá el total o facturá manualmente.",
    } as const;
  if (![tax.vat21, tax.vat105, tax.exempt, tax.other].some((s) => s.trim()))
    return {
      error:
        "Cargá al menos un importe. Si el costo no tiene IVA ni exento, indicá 0.",
    } as const;
  const input: InventoryTaxInput = {
    v: 1,
    currency: normalizeCurrencyCode(draft.currency),
    quantity,
    costTotal: amount(draft.unit_cost),
    sale,
    commission: tax.commission,
    vat21: amount(tax.vat21 || "0"),
    vat105: amount(tax.vat105 || "0"),
    exempt: amount(tax.exempt || "0"),
    other: amount(tax.other || "0"),
  };
  const result = calculateInventoryTax(input);
  if (!result.fields) return { error: result.error } as const;
  return { input, result } as const;
}

const labels = [
  ["vat21", "IVA 21% del costo"],
  ["vat105", "IVA 10,5% del costo"],
  ["exempt", "Exento del costo"],
  ["other", "Otros impuestos del costo"],
] as const;

export default function InventoryTaxFields({
  draft,
  onChange,
  disabled,
  inputClass,
}: {
  draft: PriceDraft;
  onChange: (value: Draft) => void;
  disabled: boolean;
  inputClass: string;
}) {
  const { tax } = draft;
  const { input, result, error } = previewInventoryTax(draft);
  const money = (n: number) =>
    n.toLocaleString("es-AR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  return (
    <fieldset
      disabled={disabled}
      className="space-y-3 rounded-2xl border border-sky-300/70 p-3 text-sm md:col-span-2"
    >
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          checked={tax.enabled}
          onChange={(e) =>
            onChange({ ...tax, enabled: e.target.checked, confirmed: false })
          }
        />
        Calcular impuestos por pasajero para facturar
      </label>
      {!tax.enabled ? (
        <p className="text-xs">
          Podés guardar solo el costo y completar el desglose al facturar.
        </p>
      ) : (
        <>
          <p>
            Cargá el IVA del costo de un pasajero en {draft.currency}. Los
            campos vacíos se toman como cero.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {labels.map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1">
                {label}
                <input
                  name={key}
                  inputMode="decimal"
                  className={inputClass}
                  value={tax[key]}
                  placeholder="0,00"
                  onChange={(e) =>
                    onChange({
                      ...tax,
                      [key]: e.target.value,
                      confirmed: false,
                    })
                  }
                />
              </label>
            ))}
            <label className="flex flex-col gap-1">
              IVA de la comisión
              <select
                value={tax.commission}
                className={inputClass}
                onChange={(e) =>
                  onChange({
                    ...tax,
                    commission: e.target.value as Draft["commission"],
                    confirmed: false,
                  })
                }
              >
                <option value="automatic">Automático según el costo</option>
                <option value="vat21">21%</option>
                <option value="vat10_5">10,5%</option>
                <option value="mixed">Mixto</option>
                <option value="exempt">Exento</option>
              </select>
            </label>
          </div>
          {result ? (
            <>
              <div
                className="space-y-1 text-xs tabular-nums"
                aria-live="polite"
              >
                <p>
                  Costo por pasajero {draft.currency} {money(result.cost)}
                </p>
                <p>
                  Base 21% {money(result.base21)} · IVA {money(result.iva21)}
                </p>
                <p>
                  Base 10,5% {money(result.base105)} · IVA{" "}
                  {money(result.iva105)}
                </p>
                <p>
                  Exento {money(result.exempt)} · No gravado{" "}
                  {money(result.fields.nonComputable)}
                </p>
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={tax.confirmed}
                  onChange={(e) =>
                    onChange({ ...tax, confirmed: e.target.checked })
                  }
                />
                Confirmo el desglose para una venta de {draft.currency}{" "}
                {money(input.sale)} por pasajero
              </label>
            </>
          ) : (
            <p className="text-xs" role="status">
              {error}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}
