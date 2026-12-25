// Trades whose advertising rules this app does not check yet (design §4).
// Word-based, so it is a first filter only; the owner also confirms.
const RESTRICTED =
  /\b(liquor|brewery|breweries|winery|wineries|distillery|cannabis|marijuana|dispensary|dispensaries|cbd|thc|vape|vapes|vaping|clinic|clinics|pharmacy|pharmacies|medical|dental|dentist|chiropractor|loan|loans|lending|investment|investments|insurance|crypto|mortgage)\b/i

export const isRestricted = (text: string): boolean => RESTRICTED.test(text)
