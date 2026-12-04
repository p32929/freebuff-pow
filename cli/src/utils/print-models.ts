/**
 * `freebuff-pow models`: the picker's rows, one JSON line each, for scripts.
 *
 * The same rows the TUI's picker draws for this viewer (pickerModels with the
 * session's tier and plan), with the facts the picker shows: the hours an hour
 * on the row uses (price / 5, 0 for the free experimental rows, null when
 * unpriced), whether a paid plan is required (`locked`), and whether print mode
 * could start a session on it right now without asking (`startable`: the
 * picker's Enter-without-a-question case). Read-only: nothing is admitted.
 */
import {
  getFreebuffServerAccessTier,
  getSubscriptionInfo,
} from '@codebuff/common/types/freebuff-session'
import { freebucksToHours } from '@codebuff/common/util/freebuff-hours'

import { freebucksOf, freebucksRowIntent } from './freebucks'

import type { FreebuffModelDirectory } from './freebuff-model-directory'
import type { FreebuffSessionResponse } from '../types/freebuff-session'

export interface PrintModelRow {
  id: string
  name: string
  tagline: string
  /** Hours of balance an hour on this model uses; null when unpriced. */
  hours: number | null
  locked: boolean
  startable: boolean
  default: boolean
  premium: boolean
  contextWindow: number
}

export function printModelRows(
  directory: FreebuffModelDirectory,
  session: FreebuffSessionResponse,
  defaultModel: string,
): PrintModelRow[] {
  const accessTier = getFreebuffServerAccessTier(session)
  const hasPaidSubscription = Boolean(getSubscriptionInfo(session)?.tierId)
  const freebucks = freebucksOf(session)
  return directory.pickerModels(accessTier, hasPaidSubscription).map((m) => {
    const locked = directory.planRequired(m.id, hasPaidSubscription, freebucks, accessTier)
    const intent = freebucksRowIntent(freebucks, m.id, undefined)
    return {
      id: m.id,
      name: m.displayName,
      tagline: m.tagline,
      hours: intent.price === undefined ? null : freebucksToHours(intent.price),
      locked,
      startable: !locked && intent.kind === 'allow',
      default: m.id === defaultModel,
      premium: directory.isPremium(m.id),
      contextWindow: directory.contextWindow(m.id),
    }
  })
}

/** The row `want` names: its id (catalog key or legacy id) or its display
 *  name, case-insensitively. Undefined when nothing matches. */
export function findPrintModel(
  rows: readonly PrintModelRow[],
  want: string,
): PrintModelRow | undefined {
  const w = want.trim().toLowerCase()
  return rows.find((r) => r.id.toLowerCase() === w) ?? rows.find((r) => r.name.toLowerCase() === w)
}
