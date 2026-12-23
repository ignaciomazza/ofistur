type ArcaPhase = "prepare" | "pending";

export class ArcaConnectionError extends Error {
  constructor(phase: ArcaPhase) {
    super(
      phase === "pending"
        ? "No pudimos confirmar el comprobante con ARCA. Retomá el mismo intento sin iniciar otra emisión."
        : "No pudimos comunicarnos con ARCA para preparar el comprobante. Volvé a intentarlo en unos minutos.",
    );
    this.name = "ArcaConnectionError";
  }
}

/** Only wrap SDK calls. The SDK strips the transport code on a lost response,
 * but keeps HTTP status and the numeric code of WSFE business errors. */
export async function arcaRequest<T>(
  request: Promise<T>,
  phase: ArcaPhase,
): Promise<T> {
  try {
    return await request;
  } catch (error) {
    const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
    if (typeof code === "number" || (typeof code === "string" && /^\d+$/.test(code))) {
      throw error;
    }
    if (typeof status === "number" && status >= 400 && status < 500 && status !== 408) {
      throw error;
    }
    // No automatic retries. Only the durable attempt can reconcile a missing CAE.
    throw new ArcaConnectionError(phase);
  }
}
