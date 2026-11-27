import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { NamedCandidate, NamedMovementCandidate, ObservationCandidate } from '../../src/index.js'

export const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', name)))
export const fixtureText = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8')

export const movements = (r: { candidates: readonly NamedCandidate[] }) =>
  r.candidates.filter((c): c is NamedMovementCandidate => c.kind === 'movement')
export const observations = (r: { candidates: readonly NamedCandidate[] }) =>
  r.candidates.filter((c): c is ObservationCandidate => c.kind === 'observation')
