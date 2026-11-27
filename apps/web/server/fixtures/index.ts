/**
 * Data access seam for the API routes.
 *
 * Every route in `server/api` reads through these functions and nothing else.
 * They return synthetic fixture data today. To back the app with real storage,
 * re-implement each function on `@watchfloor/db` + `@watchfloor/domain` and keep
 * the return types (`shared/types/dashboard.ts`) unchanged. See `server/README.md`.
 */
import type {
  AccountDetail, AccountsResponse, CashflowResponse, DataResponse, MetaResponse, OverviewResponse,
  PlanningResponse,
} from '../../shared/types/dashboard'
import { accounts, cashflow, data, meta, overview, planning } from './dashboard'
import { accountDetail } from './details'

export const getMeta = async (): Promise<MetaResponse> => meta
export const getOverview = async (): Promise<OverviewResponse> => overview
export const getAccounts = async (): Promise<AccountsResponse> => accounts
export const getAccountDetail = async (id: string): Promise<AccountDetail | null> => accountDetail(id)
export const getCashflow = async (): Promise<CashflowResponse> => cashflow
export const getPlanning = async (): Promise<PlanningResponse> => planning
export const getData = async (): Promise<DataResponse> => data
