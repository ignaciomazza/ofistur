// Existing public assets only. Private reservation attachments are never valid site images.
export const WEBSITE_IMAGE_LIBRARY = [
  { key: "patagonia", name: "Patagonia", path: "/images/patagonia.jpg" },
  { key: "iguazu", name: "Iguazú", path: "/images/iguazu.jpg" },
  { key: "brasil", name: "Brasil", path: "/images/brasil.jpg" },
  { key: "peru", name: "Perú", path: "/images/peru.jpg" },
  { key: "italia", name: "Italia", path: "/images/italia.jpg" },
  {
    key: "norte",
    name: "Norte argentino",
    path: "/images/norte-argentino.jpg",
  },
] as const;

export function getWebsiteLibraryImage(key: string) {
  return WEBSITE_IMAGE_LIBRARY.find((image) => image.key === key) ?? null;
}
