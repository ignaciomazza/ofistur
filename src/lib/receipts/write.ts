import { createHash } from "node:crypto";
import type { NextApiResponse } from "next";
import prisma, { type Prisma } from "@/lib/prisma";

type Tx = Prisma.TransactionClient;
export class ReceiptConflict extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message);
  }
}

// También cubre la numeración de recibos sueltos y la vinculación a una reserva.
export async function lockReceiptWrites(tx: Tx, agencyId: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(8619, ${agencyId}::int)`;
}

function responseBuffer() {
  const headers = new Map<string, string>();
  return {
    setHeader(name: string, value: string) {
      headers.set(name, value);
    },
    status(code: number) {
      return { json: (body: unknown) => ({ code, body, headers }) };
    },
  };
}
type Reply = ReturnType<typeof responseBuffer>;
type Result = ReturnType<ReturnType<Reply["status"]>["json"]>;

// Validar el saldo dentro del mismo bloqueo que la escritura. La respuesta
// HTTP no debe salir si falla el commit o un asiento dependiente.
export async function writeReceipt(
  res: NextApiResponse,
  agencyId: number,
  operation: (tx: Tx, reply: Reply) => Promise<Result>,
) {
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        await lockReceiptWrites(tx, agencyId);
        const response = await operation(tx, responseBuffer());
        if (response.code >= 400) throw new InvalidReceipt(response);
        return response;
      },
      { maxWait: 5000, timeout: 15000 },
    );
    for (const [key, value] of result.headers) res.setHeader(key, value);
    return res.status(result.code).json(result.body);
  } catch (error) {
    if (error instanceof InvalidReceipt)
      return res.status(error.result.code).json(error.result.body);
    if (error instanceof ReceiptConflict)
      return res.status(error.status).json({ error: error.message });
    throw error;
  }
}
class InvalidReceipt extends Error {
  constructor(readonly result: Result) {
    super("Recibo inválido");
  }
}

export async function receiptRequest(
  tx: Tx,
  agencyId: number,
  userId: number,
  body: Record<string, unknown>,
) {
  if (body.request_key == null) return null;
  if (
    typeof body.request_key !== "string" ||
    !/^[a-zA-Z0-9_-]{8,100}$/.test(body.request_key)
  )
    throw new ReceiptConflict("Clave de recibo inválida.", 400);
  const key = { id_agency: agencyId, request_key: body.request_key };
  const request_hash = createHash("sha256")
    .update(JSON.stringify([userId, body]))
    .digest("hex");
  const previous = await tx.receiptWriteRequest.findUnique({
    where: { id_agency_request_key: key },
  });
  if (previous && previous.request_hash !== request_hash)
    throw new ReceiptConflict("La solicitud ya se usó con datos diferentes.");
  return { data: { ...key, request_hash }, receiptId: previous?.receipt_id };
}
