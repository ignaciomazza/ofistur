import { z } from "zod";
import type { WebPackageContent, WebPackageView } from "@/types/webPackages";
const line = (max: number) => z.string().max(max);
const date = z
  .string()
  .refine(
    (v) =>
      !v ||
      (/^\d{4}-\d{2}-\d{2}$/.test(v) &&
        !Number.isNaN(Date.parse(v + "T12:00:00Z")) &&
        new Date(v + "T12:00:00Z").toISOString().slice(0, 10) === v),
    "Revisá la fecha.",
  );
export const packageSlugSchema = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .refine(
    (v) => !["detalle", "plantilla", "api", "websites"].includes(v),
    "Esa dirección está reservada.",
  );
export const packageContentSchema: z.ZodType<WebPackageContent> = z
  .object({
    schemaVersion: z.literal(1),
    title: line(100),
    summary: line(500),
    description: line(10000),
    destination: line(180),
    destinationOnRequest: z.boolean(),
    coverAssetId: z.string().uuid().nullable(),
    coverAlt: line(300),
    galleryAssetIds: z.array(z.string().uuid()).max(3),
    duration: z
      .object({
        mode: z.enum(["EXACT", "MINIMUM", "ON_REQUEST", "UNCONFIRMED"]),
        days: z.number().int().min(0).max(365).nullable(),
        nights: z.number().int().min(0).max(365).nullable(),
      })
      .strict(),
    schedule: z
      .object({
        mode: z.enum(["FIXED", "SEASON", "ON_REQUEST", "UNCONFIRMED"]),
        departures: z
          .array(z.object({ date, returnDate: date }).strict())
          .max(20),
        periods: z.array(z.object({ from: date, to: date }).strict()).max(12),
      })
      .strict(),
    pricing: z
      .object({
        mode: z.enum(["EXACT", "FROM", "ON_REQUEST", "UNCONFIRMED"]),
        amount: line(14).refine(
          (v) => !v || /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(v),
          "El importe debe ser un número positivo con hasta dos decimales.",
        ),
        currency: z.enum(["ARS", "USD", "EUR"]).nullable(),
        basis: z.enum(["PER_PERSON", "PER_GROUP", "PER_SERVICE"]),
        conditions: line(1200),
      })
      .strict(),
    services: z
      .array(
        z
          .object({
            name: line(100),
            status: z.enum(["INCLUDED", "EXCLUDED", "ON_REQUEST", "UNKNOWN"]),
            detail: line(600),
          })
          .strict(),
      )
      .max(20),
    scope: line(2500),
    conditions: line(5000),
    itinerary: line(6000),
    contact: z
      .object({
        name: line(100),
        whatsapp: line(20).refine(
          (v) => !v || /^[1-9]\d{7,14}$/.test(v),
          "Usá código de país y número, sin + ni espacios.",
        ),
      })
      .strict(),
    featured: z.boolean(),
    order: z.number().int().min(0).max(9999),
    demo: z.boolean(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    if (
      ["EXACT", "MINIMUM"].includes(c.duration.mode) &&
      c.duration.days != null &&
      c.duration.nights != null &&
      c.duration.days < c.duration.nights
    )
      issue("Los días no pueden ser menos que las noches.");
    for (const d of c.schedule.mode === "FIXED" ? c.schedule.departures : [])
      if (d.date && d.returnDate && d.returnDate < d.date)
        issue("La vuelta no puede ser anterior a la salida.");
    for (const p of c.schedule.mode === "SEASON" ? c.schedule.periods : [])
      if (p.from && p.to && p.to < p.from)
        issue("El final de temporada no puede ser anterior al inicio.");
  });
export const packageToday = (now = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
export function packageAvailable(c: WebPackageContent, today = packageToday()) {
  return c.schedule.mode === "FIXED"
    ? c.schedule.departures.some((d) => d.date >= today)
    : c.schedule.mode === "SEASON"
      ? c.schedule.periods.some((p) => p.from && p.to >= today)
      : c.schedule.mode === "ON_REQUEST";
}
export function packagePublicationIssues(
  c: WebPackageContent,
  today = packageToday(),
): string[] {
  const issues: string[] = [];
  if (c.title.trim().length < 3)
    issues.push("Escribí un título de al menos 3 caracteres.");
  if (c.summary.trim().length < 20)
    issues.push("Agregá un resumen de al menos 20 caracteres.");
  if (!c.destination.trim() && !c.destinationOnRequest)
    issues.push("Indicá el destino o elegí destino a consultar.");
  if (!c.coverAssetId || !c.coverAlt.trim())
    issues.push("Elegí una portada y describí la imagen.");
  if (c.duration.mode === "UNCONFIRMED")
    issues.push("Definí la duración o elegí a consultar.");
  if (
    ["EXACT", "MINIMUM"].includes(c.duration.mode) &&
    !(c.duration.days || c.duration.nights)
  )
    issues.push("Indicá una cantidad positiva de días o noches.");
  if (c.schedule.mode === "UNCONFIRMED")
    issues.push("Definí las fechas o elegí a consultar.");
  if (
    c.schedule.mode === "FIXED" &&
    (!packageAvailable(c, today) || c.schedule.departures.some((d) => !d.date))
  )
    issues.push(
      "Agregá al menos una salida vigente y completá todas sus fechas.",
    );
  if (
    c.schedule.mode === "SEASON" &&
    (!packageAvailable(c, today) ||
      c.schedule.periods.some((p) => !p.from || !p.to))
  )
    issues.push("Completá un período de temporada vigente.");
  if (c.pricing.mode === "UNCONFIRMED")
    issues.push("Definí el precio o elegí tarifa a consultar.");
  if (["EXACT", "FROM"].includes(c.pricing.mode)) {
    if (!c.pricing.currency) issues.push("Elegí la moneda de la tarifa.");
    if (
      !c.pricing.amount ||
      BigInt(c.pricing.amount.replace(".", "")) <= BigInt(0)
    )
      issues.push("Ingresá un importe mayor que cero.");
    if (!c.pricing.conditions.trim())
      issues.push(
        "Explicá las condiciones de la tarifa, incluida la ocupación si es por persona.",
      );
  }
  if (
    !c.services.some((s) => s.status === "INCLUDED" && s.name.trim()) &&
    c.scope.trim().length < 20
  )
    issues.push(
      "Confirmá al menos un servicio incluido o explicá el alcance de la propuesta a medida.",
    );
  if (c.services.some((s) => s.status !== "UNKNOWN" && !s.name.trim()))
    issues.push("Completá el nombre de los servicios que querés mostrar.");
  if (!/^[1-9]\d{7,14}$/.test(c.contact.whatsapp))
    issues.push("Configurá el WhatsApp comercial con código de país.");
  return issues;
}
export function createPackageContent(): WebPackageContent {
  return {
    schemaVersion: 1,
    title: "",
    summary: "",
    description: "",
    destination: "",
    destinationOnRequest: false,
    coverAssetId: null,
    coverAlt: "",
    galleryAssetIds: [],
    duration: { mode: "UNCONFIRMED", days: null, nights: null },
    schedule: { mode: "UNCONFIRMED", departures: [], periods: [] },
    pricing: {
      mode: "UNCONFIRMED",
      amount: "",
      currency: null,
      basis: "PER_PERSON",
      conditions: "",
    },
    services: [
      "Transporte",
      "Alojamiento",
      "Comidas",
      "Traslados",
      "Asistencia",
      "Actividades",
    ].map((name) => ({ name, status: "UNKNOWN", detail: "" })),
    scope: "",
    conditions: "",
    itinerary: "",
    contact: { name: "Equipo de ventas", whatsapp: "" },
    featured: false,
    order: 0,
    demo: false,
  };
}
export function createPackageCopy(
  content: WebPackageContent,
  slug: string,
  suffix = crypto.randomUUID().slice(0, 8),
) {
  const copy = structuredClone(content);
  copy.title = `${copy.title.slice(0, 85).trimEnd()} (copia)`;
  copy.featured = false;
  const prefix = slug.slice(0, 60).replace(/-+$/, "") || "paquete";
  return { content: copy, slug: `${prefix}-copia-${suffix}` };
}
export const packageAssetIds = (c: WebPackageContent) => [
  ...new Set(
    [c.coverAssetId, ...c.galleryAssetIds].filter((id): id is string =>
      Boolean(id),
    ),
  ),
];
/** Public projection never carries notes or values from inactive draft choices. */
export function publicPackageContent(
  c: WebPackageContent,
  today = packageToday(),
): WebPackageContent {
  return {
    ...c,
    destination: c.destinationOnRequest ? "" : c.destination,
    duration:
      c.duration.mode === "ON_REQUEST"
        ? { ...c.duration, days: null, nights: null }
        : { ...c.duration },
    services: c.services.filter((s) => s.status !== "UNKNOWN"),
    pricing:
      c.pricing.mode === "ON_REQUEST"
        ? { ...c.pricing, amount: "", currency: null, conditions: "" }
        : { ...c.pricing },
    schedule: {
      ...c.schedule,
      departures:
        c.schedule.mode === "FIXED"
          ? c.schedule.departures.filter((d) => d.date >= today)
          : [],
      periods:
        c.schedule.mode === "SEASON"
          ? c.schedule.periods.filter((p) => p.to >= today)
          : [],
    },
  };
}
export function packageLabels(c: WebPackageContent, today = packageToday()) {
  const duration = ["EXACT", "MINIMUM"].includes(c.duration.mode)
    ? `${c.duration.mode === "MINIMUM" ? "Desde " : ""}${[c.duration.days ? `${c.duration.days} días` : "", c.duration.nights != null ? `${c.duration.nights} noches` : ""].filter(Boolean).join(" · ")}`
    : "Duración a consultar";
  const dates =
    c.schedule.mode === "FIXED"
      ? c.schedule.departures
          .filter((d) => d.date >= today)
          .map(
            (d) =>
              formatDate(d.date) +
              (d.returnDate ? ` al ${formatDate(d.returnDate)}` : ""),
          )
          .join("\n")
      : c.schedule.mode === "SEASON"
        ? c.schedule.periods
            .filter((p) => p.to >= today)
            .map((p) => `${formatDate(p.from)} al ${formatDate(p.to)}`)
            .join("\n")
        : "Fechas a coordinar";
  const price =
    ["FROM", "EXACT"].includes(c.pricing.mode) &&
    c.pricing.amount &&
    c.pricing.currency &&
    /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(c.pricing.amount)
      ? `${c.pricing.mode === "FROM" ? "Desde " : ""}${c.pricing.currency} ${new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(c.pricing.amount))} ${c.pricing.basis === "PER_PERSON" ? "por persona" : c.pricing.basis === "PER_GROUP" ? "por grupo" : "por servicio"}\n${c.pricing.conditions}`
      : c.pricing.mode === "ON_REQUEST"
        ? "Tarifa a consultar"
        : "Importe o moneda pendientes";
  const services = (status: string) =>
    c.services
      .filter((s) => s.status === status)
      .map((s) => `• ${s.name}${s.detail ? `: ${s.detail}` : ""}`)
      .join("\n");
  return {
    duration,
    schedule: dates,
    price,
    inclusions:
      services("INCLUDED") || c.scope || "Servicios a confirmar con el equipo.",
    exclusions:
      services("EXCLUDED") || "Consultá al equipo por servicios adicionales.",
    onRequest: services("ON_REQUEST"),
  };
}
function formatDate(v: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split("-").reverse().join("/") : v;
}
export const packagePath = (p: Pick<WebPackageView, "slug">) =>
  `/viajes/${p.slug}`;
export function packageInquiry(p: WebPackageView, canonicalUrl: string) {
  return `https://wa.me/${p.content.contact.whatsapp}?text=${encodeURIComponent(`Hola ${p.content.contact.name || "equipo"}, me interesa ${p.content.title}. ${p.content.schedule.mode === "FIXED" ? "Quisiera consultar por las salidas disponibles." : "Quisiera consultar fechas y cotización."}\n${canonicalUrl}`)}`;
}
