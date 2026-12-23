// src/services/afip/salesPoints.ts
import type { AfipClient } from "@/services/afip/afipConfig";
import { arcaRequest, ArcaConnectionError } from "@/services/afip/arcaRequest";

type SalesPoint = { Nro: number };

export async function resolveSalesPoint(
  afipClient: AfipClient,
  preferred?: number | null,
): Promise<number> {
  const points: SalesPoint[] = await arcaRequest(
    afipClient.ElectronicBilling.getSalesPoints(),
    "prepare",
  ).catch((error) => {
    if (error instanceof ArcaConnectionError) throw error;
    return [];
  });

  if (!points.length) {
    throw new Error(
      "Falta punto de venta habilitado para WSFE. Revisa ARCA (FEParamGetPtosVenta).",
    );
  }

  const list = points.map((p) => p.Nro);
  if (preferred != null) {
    if (list.includes(preferred)) return preferred;
    throw new Error(
      "El punto de venta seleccionado no esta habilitado para WSFE.",
    );
  }

  return Math.min(...list);
}
