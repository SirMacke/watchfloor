/**
 * Types of the Planning projection. The projection itself runs on the server
 * (`server/services/simulate.ts`) and the page reads it from `GET /api/planning/projection`.
 */
export type { ProjectionCase, ProjectionPath, ProjectionPoint } from '../../server/services/simulate'
