import { createMilestone, createTag, deleteMilestone, getMovement, setMovementTags, tagsById } from '@watchfloor/db'
import type { CreatedResponse } from '../../shared/types/write'
import { audit, type WriteHandler } from './context'
import { notFound, WriteError } from './errors'
import * as v from './validate'

/** POST /api/tags — create a spending tag; an existing tag with the same name (any case) is returned. */
export const createTagHandler: WriteHandler<CreatedResponse> = async (ctx) => {
  const body = v.object(ctx.body, ['name'])
  const { tag, created } = await createTag(ctx.db, v.text(body, 'name', { max: 60 }))
  if (created) await audit(ctx, 'tag.created', tag.id)
  return { id: tag.id }
}

/** PUT /api/movements/:id/tags — replace a movement's tags. */
export const setMovementTagsHandler: WriteHandler<CreatedResponse> = async (ctx) => {
  const id = v.param(ctx.params, 'id')
  if (!await getMovement(ctx.db, id)) throw notFound('Movement')
  const body = v.object(ctx.body, ['tagIds'])
  const tagIds = [...new Set(v.list(body, 'tagIds', { max: 20 }).map((_, i, all) => v.id(all as never, String(i))))]
  if ((await tagsById(ctx.db, tagIds)).length !== tagIds.length) throw notFound('Tag', 'tagIds')
  await setMovementTags(ctx.db, id, tagIds)
  await audit(ctx, 'movement.tagged', id)
  return { id }
}

/** POST /api/milestones — a dated flag on the chart, optionally linked to a tag (D-0019). */
export const createMilestoneHandler: WriteHandler<CreatedResponse> = async (ctx) => {
  const body = v.object(ctx.body, ['date', 'label', 'tagId'])
  const tagId = v.optId(body, 'tagId') ?? null
  if (tagId && !(await tagsById(ctx.db, [tagId])).length) throw notFound('Tag', 'tagId')
  const row = await createMilestone(ctx.db, { date: v.date(body, 'date'), label: v.text(body, 'label', { max: 80 }), tagId })
  await audit(ctx, 'milestone.created', row.id)
  return { id: row.id }
}

/** DELETE /api/milestones/:id */
export const deleteMilestoneHandler: WriteHandler<CreatedResponse> = async (ctx) => {
  const id = v.param(ctx.params, 'id')
  if (ctx.body !== undefined && ctx.body !== null && Object.keys(ctx.body as object).length) throw new WriteError(400, 'unknown_field', 'No body expected')
  if (!await deleteMilestone(ctx.db, id)) throw notFound('Milestone')
  await audit(ctx, 'milestone.deleted', id)
  return { id }
}
