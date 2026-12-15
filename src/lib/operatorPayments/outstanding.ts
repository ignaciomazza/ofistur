// El mismo pago puede aparecer como inversión y como vencimiento pagado.
// Primero se compensa lo ya saldado en esa moneda.
export function outstandingOperatorAmount(args: {
  hasDues: boolean;
  cost: number;
  pending: number;
  settled: number;
  applied: number;
}) {
  const { hasDues, cost, pending, settled, applied } = args;
  if (!hasDues) return cost - applied;
  return pending > 0 ? pending - Math.max(0, applied - settled) : 0;
}
