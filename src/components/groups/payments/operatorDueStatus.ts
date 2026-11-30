export function getRegisteredOperatorDueStatus(
  status: string | null | undefined,
) {
  const label = status?.trim() ?? "";
  const value = label.toUpperCase();

  switch (value) {
    case "PAGO":
    case "PAGADO":
    case "PAGADA":
      return { value: "PAGADA", label: "Pagado" };
    case "CANCELADO":
    case "CANCELADA":
      return { value: "CANCELADA", label: "Cancelado" };
    case "PARCIAL":
      return { value, label: "Parcial" };
    case "PENDIENTE":
      return { value, label: "Pendiente" };
    default:
      return { value, label };
  }
}
