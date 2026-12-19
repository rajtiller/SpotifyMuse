/** kworb market codes (ISO 3166-1 alpha-2, lowercase, plus "global") with names and aliases. */
export const COUNTRIES: Record<string, { name: string; aliases?: string[] }> = {
  global: { name: "Global", aliases: ["worldwide", "world", "global"] },
  us: { name: "United States", aliases: ["usa", "us", "u.s.", "u.s", "america", "united states", "the us", "the states"] },
  gb: { name: "United Kingdom", aliases: ["uk", "u.k.", "britain", "great britain", "england", "united kingdom"] },
  ca: { name: "Canada" },
  au: { name: "Australia" },
  nz: { name: "New Zealand" },
  ie: { name: "Ireland" },
  de: { name: "Germany" },
  fr: { name: "France" },
  es: { name: "Spain" },
  it: { name: "Italy" },
  nl: { name: "Netherlands", aliases: ["holland", "the netherlands"] },
  be: { name: "Belgium" },
  se: { name: "Sweden" },
  no: { name: "Norway" },
  dk: { name: "Denmark" },
  fi: { name: "Finland" },
  pl: { name: "Poland" },
  pt: { name: "Portugal" },
  at: { name: "Austria" },
  ch: { name: "Switzerland" },
  br: { name: "Brazil" },
  mx: { name: "Mexico" },
  ar: { name: "Argentina" },
  cl: { name: "Chile" },
  co: { name: "Colombia" },
  pe: { name: "Peru" },
  jp: { name: "Japan" },
  kr: { name: "South Korea", aliases: ["korea", "south korea"] },
  in: { name: "India" },
  id: { name: "Indonesia" },
  ph: { name: "Philippines", aliases: ["the philippines"] },
  th: { name: "Thailand" },
  vn: { name: "Vietnam" },
  my: { name: "Malaysia" },
  sg: { name: "Singapore" },
  tw: { name: "Taiwan" },
  hk: { name: "Hong Kong" },
  tr: { name: "Turkey", aliases: ["türkiye", "turkiye"] },
  za: { name: "South Africa" },
  ng: { name: "Nigeria" },
  eg: { name: "Egypt" },
  sa: { name: "Saudi Arabia" },
  ae: { name: "United Arab Emirates", aliases: ["uae"] },
};

export function countryName(code: string): string {
  return COUNTRIES[code]?.name ?? code.toUpperCase();
}

/** Phrase used in answers: "globally" / "in the United States". */
export function marketPhrase(code: string): string {
  if (code === "global") return "globally";
  const name = countryName(code);
  return /^(United|Netherlands|Philippines)/.test(name) ? `in the ${name}` : `in ${name}`;
}

/** Map free text ("UK", "the US", "germany", "gb") to a kworb code, or null. */
export function resolveCountry(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim().toLowerCase().replace(/^the\s+/, "");
  if (COUNTRIES[s]) return s;
  for (const [code, c] of Object.entries(COUNTRIES)) {
    if (c.name.toLowerCase() === s) return code;
    if (c.aliases?.some((a) => a.replace(/^the\s+/, "") === s)) return code;
  }
  return null;
}
