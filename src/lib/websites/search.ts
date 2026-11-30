/** Match Spanish labels independently of case, accents and surrounding spaces. */
export function websiteSearchMatches(text: string, query: string): boolean {
  const normalize = (value: string) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("es")
      .trim();
  return normalize(text).includes(normalize(query));
}
