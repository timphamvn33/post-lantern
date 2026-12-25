// Trades whose advertising rules this app does not check yet (design §4).
// Word-based, so it is a first filter only; the owner also confirms.
const RESTRICTED =
  /\b(liquor|brewery|breweries|winery|wineries|distillery|cannabis|marijuana|dispensary|dispensaries|cbd|thc|vape|vapes|vaping|clinic|clinics|pharmacy|pharmacies|medical|dental|dentist|chiropractor|loan|loans|lending|investment|investments|insurance|crypto|mortgage)\b/i

// Ordinary businesses mention some of those words ("loan cars", "insurance companies"),
// so in free text only words that name the trade itself count.
const RESTRICTED_TRADE =
  /\b(liquor store|brewery|breweries|winery|wineries|distillery|cannabis|marijuana|dispensary|dispensaries|(?:cbd|thc) (?:oils?|products?|shop|store|gummies)|vape shop|vaping|(?:medical|dental) (?:clinic|office|practice|center|spa)|pharmacy|pharmacies|dentist|chiropractor|(?:payday|title|personal|auto|home) loans?|lending|insurance (?:agency|agent|broker)|investment (?:advisor|adviser|firm|services)|crypto|mortgage (?:broker|lender))\b/i

export const isRestricted = (text: string): boolean => RESTRICTED.test(text)

/** The first restricted wording and the field it is in, so the owner can reword it. */
export function findRestricted(profile: {
  name: string
  description: string
  services: string
}): { word: string; field: 'Name' | 'Description' | 'Services' } | null {
  const checks = [
    ['Name', profile.name, RESTRICTED],
    ['Description', profile.description, RESTRICTED_TRADE],
    ['Services', profile.services, RESTRICTED_TRADE],
  ] as const
  for (const [field, text, pattern] of checks) {
    const word = pattern.exec(text)?.[0]
    if (word) return { word, field }
  }
  return null
}
