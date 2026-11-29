import { avanzaParser } from './avanza.js'
import { etoroActivityParser, etoroClosedPositionsParser } from './etoro.js'
import { paypalParser } from './paypal.js'
import { savelendParser } from './savelend.js'
import { wiseParser } from './wise.js'
import { montroseParser } from './montrose.js'
import { kameoParser } from './kameo.js'
import { fundingpartnerParser } from './fundingpartner.js'
import { revolutParser } from './revolut.js'
import type { NamedParserInfo } from './common.js'

export * from './common.js'
export * from './reconstruct.js'
export * from './avanza.js'
export * from './savelend.js'
export * from './wise.js'
export * from './paypal.js'
export * from './etoro.js'
export * from './montrose.js'
export * from './kameo.js'
export * from './fundingpartner.js'
export * from './revolut.js'
export * from './xlsx.js'
export { readWorkbookXml } from './xlsx-raw.js'
export * from './run.js'

export const namedParsers: readonly NamedParserInfo[] = [
  avanzaParser, savelendParser, wiseParser, paypalParser, etoroActivityParser, etoroClosedPositionsParser,
  montroseParser, kameoParser, fundingpartnerParser, revolutParser,
]

/** Ids of the named parsers whose header heuristic matches. Empty means: use the generic CSV mapper. */
export function detectNamedFormat(headerRow: readonly unknown[]): string[] {
  return namedParsers.filter((parser) => parser.detect(headerRow)).map((parser) => parser.id)
}
