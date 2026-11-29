/**
 * Read side of the API: every GET route calls one of these and nothing else (server/README.md).
 * Each builds on the shared read model (`model.ts`), rebuilt when the data changes.
 */
import type {
  AccountDetail, AccountsResponse, CashflowResponse, ClassDetail, DataResponse, MetaResponse, OverviewResponse, PlanningInputs, PlanningResponse,
} from '../../shared/types/dashboard'
import * as pages from './dashboard'
import { accountDetail, classPage } from './details'
import { useModel } from './model'
import { simulate, type ProjectionCase, type ProjectionPath } from './simulate'

export const getMeta = async (): Promise<MetaResponse> => pages.meta(await useModel())
export const getOverview = async (): Promise<OverviewResponse> => pages.overview(await useModel())
export const getAccounts = async (): Promise<AccountsResponse> => pages.accounts(await useModel())
/** An account by slug, id or a slug it had before a rename; the old class addresses answer too (`detail.path` is the page's address now). */
export const getAccountDetail = async (ref: string): Promise<AccountDetail | null> => accountDetail(await useModel(), ref)
/** A class page by its id (`cash`, `brokerage`, …). */
export const getAssetClass = async (id: string): Promise<ClassDetail | null> => classPage(await useModel(), id)
export const getCashflow = async (): Promise<CashflowResponse> => pages.cashflow(await useModel())
export const getPlanning = async (): Promise<PlanningResponse | null> => pages.planning(await useModel())
export const getData = async (): Promise<DataResponse> => pages.data(await useModel())

export const PROJECTION_CASES: ProjectionCase[] = ['base', 'part', 'low', 'high']
/** The Planning projection for the given inputs (defaults from `getPlanning`), one path per case. */
export async function getProjection(inputs: Partial<PlanningInputs> = {}): Promise<Record<ProjectionCase, ProjectionPath> | null> {
  const plan = await getPlanning()
  if (!plan) return null
  const merged: PlanningInputs = {
    ...plan.defaults, income: Number(plan.defaults.income), spending: Number(plan.defaults.spending), ...inputs,
  }
  return Object.fromEntries(PROJECTION_CASES.map(kind => [kind, simulate(plan, merged, kind)])) as Record<ProjectionCase, ProjectionPath>
}
