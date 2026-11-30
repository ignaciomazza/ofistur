import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWebsiteDocument,
  createWebsiteElement,
} from "@/lib/websites/elements";
import { createWebsiteBackground } from "@/lib/websites/background";
import { createPackageContent } from "@/lib/web-packages/content";
import { publishedPackageViews } from "@/lib/web-packages/publication";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ default: { $queryRaw: query } }));
import {
  readPublishedMediaAsset,
  readPublishedWebsite,
} from "@/services/websites/publication";

const siteId = "11111111-1111-4111-8111-111111111111";
const imageId = "22222222-2222-4222-8222-222222222222";
const otherImageId = "33333333-3333-4333-8333-333333333333";
const media = {
  source: "LIBRARY",
  library_key: "patagonia",
  storage_key: null,
  id_agency: 1,
  website_id: 5,
};
function packageRow() {
  const content = createPackageContent();
  Object.assign(content, {
    title: "Propuesta pública",
    summary: "Una propuesta para comprobar la lectura pública del catálogo.",
    destination: "Patagonia",
    coverAssetId: otherImageId,
    coverAlt: "Lago de prueba",
    scope: "El vendedor prepara una propuesta según cada consulta.",
    contact: { name: "Equipo", whatsapp: "5491100000000" },
  });
  content.duration.mode =
    content.pricing.mode =
    content.schedule.mode =
      "ON_REQUEST";
  return { id: siteId, slug: "prueba", status: "PUBLISHED", content };
}
beforeEach(() => {
  query.mockReset();
});

describe("fresh public website reads", () => {
  it("rejects invalid identities before accessing the database", async () => {
    expect(await readPublishedWebsite("incorrecto")).toBeNull();
    expect(await readPublishedMediaAsset(siteId, "incorrecto")).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
  it("does not retain missing or previously published sites between calls", async () => {
    const document = createWebsiteDocument("Agencia");
    query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: siteId,
          websiteId: 5,
          agencyId: 1,
          document,
          packageRows: [],
        },
      ])
      .mockResolvedValueOnce([]);
    expect(await readPublishedWebsite(siteId)).toBeNull();
    expect((await readPublishedWebsite(siteId))?.document).toEqual(document);
    expect(await readPublishedWebsite(siteId)).toBeNull();
    expect(query).toHaveBeenCalledTimes(3);
  });
  it("rejects an invalid published document instead of exposing its media", async () => {
    query.mockResolvedValue([
      { ...media, id: siteId, document: {}, packageRows: [] },
    ]);
    expect(await readPublishedWebsite(siteId)).toBeNull();
    expect(await readPublishedMediaAsset(siteId, imageId)).toBeNull();
  });
  it("keeps a public projection with ordering and no unconfirmed notes", async () => {
    const first = packageRow(),
      second = packageRow(),
      expired = packageRow();
    first.content.order = 2;
    first.content.services[0].detail = "Nota todavía sin confirmar";
    second.content.order = 1;
    second.content.title = "Primera propuesta";
    expired.content.schedule = {
      mode: "FIXED",
      departures: [{ date: "2000-01-01", returnDate: "" }],
      periods: [],
    };
    query.mockResolvedValue([
      {
        id: siteId,
        websiteId: 5,
        agencyId: 1,
        document: createWebsiteDocument("Agencia"),
        packageRows: [
          first,
          second,
          expired,
          { ...first, status: "PAUSED" },
          { ...first, content: {} },
        ],
      },
    ]);
    const result = await readPublishedWebsite(siteId);
    expect(result?.packages.map((p) => p.content.title)).toEqual([
      second.content.title,
      first.content.title,
    ]);
    expect(result?.packages.every((p) => !p.content.services.length)).toBe(
      true,
    );
    expect(first.content.services[0].detail).toBe("Nota todavía sin confirmar");
    expect(Object.keys(result!)).toEqual([
      "id",
      "websiteId",
      "agencyId",
      "document",
      "packages",
    ]);
  });
  it("rechecks an image referenced in a shared header or container background", async () => {
    const document = createWebsiteDocument("Agencia");
    const image = {
      ...createWebsiteElement("image"),
      type: "image" as const,
      assetId: imageId,
      alt: "Logo",
    };
    document.shared = { header: [image], footer: [] };
    query.mockResolvedValue([{ ...media, document, packageRows: [] }]);
    expect(await readPublishedMediaAsset(siteId, imageId)).toEqual(media);
    const container = createWebsiteElement("container");
    if (container.type !== "container") throw Error("Container expected");
    container.backgroundImage = createWebsiteBackground(imageId);
    document.shared = { header: [], footer: [container] };
    expect(await readPublishedMediaAsset(siteId, imageId)).toEqual(media);
    container.backgroundImage = null;
    expect(await readPublishedMediaAsset(siteId, imageId)).toBeNull();
  });
  it.each(["cover", "gallery"])(
    "authorizes only a valid published package's %s image",
    async (kind) => {
      const row = packageRow();
      if (kind === "cover") row.content.coverAssetId = imageId;
      else row.content.galleryAssetIds = [imageId];
      query.mockResolvedValue([
        {
          ...media,
          document: createWebsiteDocument("Agencia"),
          packageRows: [row],
        },
      ]);
      expect(await readPublishedMediaAsset(siteId, imageId)).toEqual(media);
      row.status = "PAUSED";
      expect(await readPublishedMediaAsset(siteId, imageId)).toBeNull();
      row.status = "PUBLISHED";
      row.content.schedule = {
        mode: "FIXED",
        departures: [{ date: "2000-01-01", returnDate: "" }],
        periods: [],
      };
      expect(await readPublishedMediaAsset(siteId, imageId)).toBeNull();
    },
  );
  it("does not authorize unrelated or incomplete package images", async () => {
    const row = packageRow();
    query.mockResolvedValue([
      {
        ...media,
        document: createWebsiteDocument("Agencia"),
        packageRows: [row],
      },
    ]);
    expect(await readPublishedMediaAsset(siteId, imageId)).toBeNull();
    row.content.coverAssetId = imageId;
    row.content.contact.whatsapp = "";
    expect(await readPublishedMediaAsset(siteId, imageId)).toBeNull();
  });
  it("reevaluates validity on each projection without a time-based cache", () => {
    const row = packageRow();
    row.content.schedule = {
      mode: "SEASON",
      departures: [],
      periods: [{ from: "2027-01-01", to: "2027-02-01" }],
    };
    expect(publishedPackageViews([row], "2027-02-01")).toHaveLength(1);
    expect(publishedPackageViews([row], "2027-02-02")).toEqual([]);
  });
});
