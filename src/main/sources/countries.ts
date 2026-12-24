/**
 * Which country a channel belongs to, read from the ways providers write it.
 *
 * The same channel name exists in many countries, with a different schedule in
 * each, so the country decides between guide entries that are otherwise equal.
 */

/** Codes as they appear in front of a name, mapped to one spelling. */
const CODES: Record<string, string> = {
  GB: 'uk', UK: 'uk', US: 'us', USA: 'us', CA: 'ca', CAN: 'ca', AU: 'au', AUS: 'au', NZ: 'nz', IE: 'ie',
  DE: 'de', GER: 'de', AT: 'at', CH: 'ch', FR: 'fr', BE: 'be', NL: 'nl', LU: 'lu', IT: 'it', ITA: 'it',
  ES: 'es', ESP: 'es', PT: 'pt', POR: 'pt', BR: 'br', MX: 'mx', CO: 'co', CL: 'cl', PE: 'pe',
  TR: 'tr', TUR: 'tr', AZ: 'az', GR: 'gr', CY: 'cy', AL: 'al', ALB: 'al', XK: 'al', MK: 'mk', BG: 'bg', RO: 'ro',
  RS: 'rs', SRB: 'rs', HR: 'hr', CRO: 'hr', BA: 'ba', BIH: 'ba', SI: 'si', ME: 'me', HU: 'hu', CZ: 'cz', SK: 'sk',
  PL: 'pl', POL: 'pl', UA: 'ua', RU: 'ru', RUS: 'ru', BY: 'by', LT: 'lt', LV: 'lv', EE: 'ee',
  SE: 'se', SWE: 'se', NO: 'no', NOR: 'no', DK: 'dk', FI: 'fi', IS: 'is',
  IL: 'il', IR: 'ir', IN: 'in', PK: 'pk', BD: 'bd', LK: 'lk', AF: 'af', UZ: 'uz', KZ: 'kz', GE: 'ge', AM: 'am',
  JP: 'jp', KR: 'kr', CN: 'cn', HK: 'hk', TW: 'tw', PH: 'ph', TH: 'th', VN: 'vn', ID: 'id', MY: 'my', SG: 'sg',
  ZA: 'za', EG: 'eg', MA: 'ma', DZ: 'dz', TN: 'tn', SA: 'sa', AE: 'ae', QA: 'qa', KW: 'kw', LB: 'lb', IQ: 'iq',
  // In front of a name this is nearly always "Arabic", not Argentina.
  AR: 'arabic', ARG: 'ar'
}

/** Country names as providers write them, in the languages the lists use. */
const NAMES: Record<string, string> = {
  'united kingdom': 'uk', england: 'uk', ingiltere: 'uk', 'reino unido': 'uk',
  'united states': 'us', america: 'us', amerika: 'us', 'estados unidos': 'us',
  canada: 'ca', kanada: 'ca', australia: 'au', avustralya: 'au', 'new zealand': 'nz', ireland: 'ie',
  germany: 'de', deutschland: 'de', almanya: 'de', alemania: 'de', allemagne: 'de',
  austria: 'at', osterreich: 'at', avusturya: 'at', switzerland: 'ch', schweiz: 'ch', isvicre: 'ch', suisse: 'ch',
  france: 'fr', francais: 'fr', fransa: 'fr', frankreich: 'fr', francia: 'fr',
  belgium: 'be', belcika: 'be', belgique: 'be', netherlands: 'nl', hollanda: 'nl', nederland: 'nl', holland: 'nl',
  italy: 'it', italia: 'it', italya: 'it', italien: 'it', spain: 'es', espana: 'es', ispanya: 'es', spanien: 'es',
  portugal: 'pt', portekiz: 'pt', brazil: 'br', brasil: 'br', brezilya: 'br', mexico: 'mx', meksika: 'mx',
  argentina: 'ar', colombia: 'co', chile: 'cl', peru: 'pe',
  turkey: 'tr', turkiye: 'tr', turkei: 'tr', turquia: 'tr', azerbaijan: 'az', azerbaycan: 'az',
  greece: 'gr', yunanistan: 'gr', grecia: 'gr', cyprus: 'cy', albania: 'al', arnavutluk: 'al', kosovo: 'al',
  macedonia: 'mk', bulgaria: 'bg', bulgaristan: 'bg', romania: 'ro', romanya: 'ro', serbia: 'rs', sirbistan: 'rs',
  croatia: 'hr', hirvatistan: 'hr', bosnia: 'ba', bosna: 'ba', slovenia: 'si', montenegro: 'me',
  hungary: 'hu', macaristan: 'hu', czechia: 'cz', 'czech republic': 'cz', slovakia: 'sk',
  poland: 'pl', polska: 'pl', polonya: 'pl', ukraine: 'ua', ukrayna: 'ua', russia: 'ru', rusya: 'ru',
  belarus: 'by', lithuania: 'lt', latvia: 'lv', estonia: 'ee',
  sweden: 'se', isvec: 'se', sverige: 'se', norway: 'no', norvec: 'no', norge: 'no', denmark: 'dk', danimarka: 'dk',
  danmark: 'dk', finland: 'fi', suomi: 'fi', iceland: 'is',
  israel: 'il', israil: 'il', iran: 'ir', india: 'in', hindistan: 'in', pakistan: 'pk', bangladesh: 'bd',
  uzbekistan: 'uz', ozbekistan: 'uz', kazakhstan: 'kz', armenia: 'am',
  japan: 'jp', korea: 'kr', china: 'cn', philippines: 'ph', thailand: 'th', vietnam: 'vn', indonesia: 'id',
  malaysia: 'my', 'south africa': 'za', egypt: 'eg', morocco: 'ma', algeria: 'dz', tunisia: 'tn', arabic: 'arabic'
}

/**
 * What can stand between a country code and the rest of the name. A hyphen
 * counts only with a space before it, or "DE-LUX" would be a German "LUX".
 */
const AFTER_CODE = /^\s*[|┃│¦[({⫸▎]*\s*([A-Z]{2,3})(?:\s*[|┃│¦\])}:➾►▎•●]+|\s+-)\s*(?=\S)/u
/** Only these are common enough with a plain space, and are not also words. */
const SPACED_CODE = /^\s*(US|USA|UK|CA)(?:\s+|-\s*)(?=\S)/

/** Splits "TR | Alto 2" into its country and "Alto 2". */
export function leadingCountry(name: string): { country: string | null; rest: string } {
  const match = AFTER_CODE.exec(name) ?? SPACED_CODE.exec(name)
  const country = match ? CODES[match[1]!] : undefined
  if (!match || !country) return { country: null, rest: name }
  return { country, rest: name.slice(match[0].length) }
}

/** "Alto Germany" → the country, and how many words it took. */
export function trailingCountry(words: string[]): { country: string; length: number } | null {
  for (const length of [2, 1]) {
    // Something has to be left over: "Italia" alone is a channel, not a place.
    if (words.length <= length) continue
    const country = NAMES[words.slice(-length).join(' ')]
    if (country) return { country, length }
  }
  return null
}

/** The country a category is about: "TR - Sport", "Almanya - Germany", "Italy". */
export function categoryCountry(category: string, words: string[]): string | null {
  const { country } = leadingCountry(category)
  if (country) return country

  const found = new Set<string>()
  for (let i = 0; i < words.length; i++) {
    const hit = NAMES[words[i]!] ?? NAMES[`${words[i]} ${words[i + 1] ?? ''}`]
    if (hit) found.add(hit)
  }
  // A category naming two countries says nothing about which one this is.
  return found.size === 1 ? [...found][0]! : null
}

/** "AltoSports2.tr" and "AltoSports2.tr@SD" end in their country. */
export function idCountry(guideId: string): string | null {
  const match = /[a-z].*\.([a-z]{2})(?:@.*)?$/i.exec(guideId)
  if (!match) return null
  const code = match[1]!.toUpperCase()
  // Here the code is a domain ending, where "ar" does mean Argentina.
  return code === 'AR' ? 'ar' : CODES[code] ?? null
}
