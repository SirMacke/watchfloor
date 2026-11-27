/**
 * The Planning projection lives on the server (`server/services/simulate.ts`, served by
 * `GET /api/planning/projection`). The page re-uses the same pure function here so inputs respond
 * instantly while typing; there is one implementation.
 */
export { simulate } from '../../server/services/simulate'
export type { ProjectionCase, ProjectionPath, ProjectionPoint } from '../../server/services/simulate'
