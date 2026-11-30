export type ReceiptSource = "standard" | "groups";
export type ReceiptSourceCursors = Record<ReceiptSource, number | null>;
type Page<T> = { items: T[]; nextCursor: number | null };

// A null cursor means exhausted after the first page. Each source advances
// independently, including when the other source has no more rows.
export async function loadReceiptSourcePage<T>(args: {
  reset: boolean;
  cursors: ReceiptSourceCursors;
  load: (source: ReceiptSource, cursor: number | null) => Promise<Page<T>>;
}): Promise<Record<ReceiptSource, Page<T>>> {
  const load = async (source: ReceiptSource): Promise<Page<T>> => {
    const cursor = args.reset ? null : args.cursors[source];
    if (!args.reset && cursor === null) return { items: [], nextCursor: null };
    const page = await args.load(source, cursor);
    if (
      !Array.isArray(page.items) ||
      (page.nextCursor !== null &&
        (!Number.isSafeInteger(page.nextCursor) ||
          page.nextCursor <= 0 ||
          (cursor !== null && page.nextCursor >= cursor)))
    )
      throw new Error(
        "La lista de recibos cambió o su paginación es inválida. Actualizá la consulta.",
      );
    return page;
  };
  const [standard, groups] = await Promise.all([
    load("standard"),
    load("groups"),
  ]);
  return { standard, groups };
}
