/**
 * `freebuff -p "<prompt>"`: one turn without the TUI, the answer on stdout.
 *
 * FULL PERMISSION, by the user's choice, and only here (the TUI is unchanged):
 *   - nothing asks: there is no approval step, and `ask_user` answers "skipped";
 *   - no file is blocked: the sensitive-file filter the TUI passes
 *     (create-run-config.ts) is replaced by one that allows everything;
 *   - repository `.agents` load as with `--trust-agents` (index.tsx);
 *   - no sandbox: the OS sandbox only ever wraps a sponsored run, and this mode
 *     never starts one (no offer card is shown or accepted), so every command
 *     runs as the user, unconfined.
 *
 * TOOLS. Each call is a line of its own, `→ <tool> <json input>`, and its
 * outcome one indented line under it (utils/print-tools.ts), never mixed
 * into the answer's text.
 *
 * ADVERT. The first stdout line is the ad the TUI's above-input slot would
 * show for this prompt, `[Advert: ...]`, or a line saying there was none. No
 * impression is reported: nobody is known to have seen a print-mode line, so
 * an advertiser is never charged for one.
 *
 * SESSION. Free mode needs an admitted session (an hour on one model). One
 * claim per model is kept in `print-session.json` and reused while it is
 * active, so a series of `-p` runs on a model spends one session, not one
 * each. `-m <model>` picks the model (any row `models` lists and the viewer
 * can start); without it, the one Freebuff would pick. Admission only goes
 * ahead when it spends nothing the user would be asked about in the TUI.
 */
import fs from 'fs'
import path from 'path'

import { MAX_AGENT_STEPS_DEFAULT } from '@codebuff/common/constants/agents'
import { sanitizeTerminalStrings } from '@codebuff/common/util/terminal-safe-text'

import { buildAdAuctionRequest } from './ads/ad-request'
import { gravityIndexRunMetadata } from './ads/gravity-index-run-metadata'
import { freebuffAdmissionNotice } from './hooks/use-freebuff-chat-admission'
import { resolveFreebuffModelPickForSession } from './hooks/use-freebuff-session'
import { isWithheldAdResponse } from './hooks/use-gravity-ad'
import {
  freebuffDefaultModelForSession,
  getSelectedFreebuffReasoningEffort,
  useFreebuffModelStore,
} from './state/freebuff-model-store'
import { getFreebuffModelDirectory } from './state/freebuff-catalog-store'
import { getAuthToken } from './utils/auth'
import { getCodebuffClient } from './utils/codebuff-client'
import { getConfigDir } from './utils/config-dir'
import { AGENT_MODE_TO_COST_MODE } from './utils/constants'
import { freebucksOf, freebucksRowIntent } from './utils/freebucks'
import { getAgentIdForMode } from './utils/freebuff-agent-selection'
import {
  freebuffModelCatalogInitialLoad,
  runWithFreebuffCatalogStaleRetry,
  startFreebuffModelCatalog,
} from './utils/freebuff-model-catalog'
import { callFreebuffSession } from './utils/freebuff-session-api'
import {
  clientDescriptorMetadata,
  freebuffSessionMetadata,
  newFreebuffCliInstanceId,
} from './utils/freebuff-session-identity'
import { loadAgentDefinitions } from './utils/local-agent-registry'
import { logger } from './utils/logger'
import {
  createAdvertFirstWriter,
  formatAdvertLine,
  type PrintAdvert,
} from './utils/print-advert'
import { findPrintModel, printModelRows, type PrintModelRow } from './utils/print-models'
import { formatToolCall, formatToolResult } from './utils/print-tools'

const AD_WAIT_MS = 8_000

const sessionFile = () => path.join(getConfigDir(), 'print-session.json')

/** Saved claims, one per model: `{ claims: { [model]: instanceId } }`. The
 *  first release saved one `{ instanceId, model }`; it reads as one claim. */
function readSavedClaims(): Record<string, string> {
  try {
    const saved = JSON.parse(fs.readFileSync(sessionFile(), 'utf8'))
    if (saved?.claims && typeof saved.claims === 'object') return saved.claims
    return typeof saved?.instanceId === 'string' && typeof saved?.model === 'string'
      ? { [saved.model]: saved.instanceId }
      : {}
  } catch {
    return {}
  }
}

function saveClaim(model: string, instanceId: string): void {
  const claims = { ...readSavedClaims(), [model]: instanceId }
  fs.writeFileSync(sessionFile(), JSON.stringify({ claims }), { mode: 0o600 })
}

/** The viewer's picker rows, read-only, from one session GET. */
async function readModels(token: string): Promise<{
  rows: PrintModelRow[]
  session: Awaited<ReturnType<typeof callFreebuffSession>>
}> {
  const session = await callFreebuffSession('GET', token, {
    instanceId: newFreebuffCliInstanceId(),
    multiSession: true,
  })
  if (session.status === 'banned' || session.status === 'country_blocked') {
    throw new Error(freebuffAdmissionNotice(session) ?? session.status)
  }
  const directory = getFreebuffModelDirectory()
  const { hasExplicitPick, selectedModel } = useFreebuffModelStore.getState()
  const def = resolveFreebuffModelPickForSession(
    hasExplicitPick ? selectedModel : freebuffDefaultModelForSession(session),
    session,
  )
  return { rows: printModelRows(directory, session, def), session }
}

/**
 * The instance id of an active session on `want` (or the default model),
 * admitting one if needed. Throws a user-facing message.
 *
 * ponytail: one claim per model, each a session hour of its own; a switch
 * never ends the other model's session, the TUI's "end it?" question has no
 * one to ask here.
 */
async function admitSession(token: string, want?: string): Promise<string> {
  const { rows, session: probe } = await readModels(token)
  let model = rows.find((r) => r.default)?.id
  if (want !== undefined) {
    const row = findPrintModel(rows, want)
    if (!row) {
      throw new Error(
        `No Freebuff model "${want}". The models are: ${rows.map((r) => r.id).join(', ')} (see \`models\`).`,
      )
    }
    if (row.locked) throw new Error(`${row.name} needs a paid Freebuff plan.`)
    model = row.id
  }
  if (!model) throw new Error('Freebuff offered no model to run on.')

  const saved = readSavedClaims()[model]
  if (saved) {
    const session = await callFreebuffSession('GET', token, {
      instanceId: saved,
      multiSession: true,
    })
    if (session.status === 'active' && session.instanceId === saved && session.model === model) {
      useFreebuffModelStore.getState().setSelectedModel(session.model)
      return saved
    }
  }
  // Print mode asks nothing: what the TUI would put to you as a question
  // (spend hours, or the earned balance) it takes as yes, as the full
  // permission it runs with does for tools. Only what cannot start at all
  // (a plan it needs, a balance too low) is refused. Said on stderr, so the
  // reply on stdout stays the answer.
  const intent = freebucksRowIntent(freebucksOf(probe), model, undefined)
  if (intent.kind === 'paywall') {
    throw new Error(
      `${model} cannot start: it needs a paid Freebuff plan or more hours than are left. Pick another model (\`models\` lists them).`,
    )
  }
  if (intent.kind === 'confirm' && intent.price !== undefined) {
    process.stderr.write(
      `Starting ${model}: ${intent.price} hour(s) from your Freebuff allowance${intent.walletSpend ? `, ${intent.walletSpend} from your balance` : ''}.\n`,
    )
  }
  // A claim that is no longer active is single-use: admit on a fresh one.
  const instanceId = newFreebuffCliInstanceId()
  let session = await callFreebuffSession('POST', token, {
    instanceId,
    multiSession: true,
    model,
  })
  // Another session holds the account's slot (limited access allows one
  // across CLI and Desktop; a run on another model keeps its own): the TUI
  // asks "Take over?", and print mode asks nothing, so it takes over, once.
  if (
    (session.status === 'purchase_capacity' ||
      session.status === 'purchase_in_use' ||
      session.status === 'premium_slot_taken') &&
    session.currentInstanceId
  ) {
    process.stderr.write(
      `Took over the other Freebuff session (${session.status}) to run ${model} here.\n`,
    )
    session = await callFreebuffSession('POST', token, {
      instanceId,
      multiSession: true,
      model,
      takeoverInstanceId: session.currentInstanceId,
    })
  }
  if (session.status !== 'active') {
    throw new Error(
      freebuffAdmissionNotice(session) ??
        `Freebuff did not start a session (${session.status}).`,
    )
  }
  saveClaim(model, session.instanceId)
  useFreebuffModelStore.getState().setSelectedModel(session.model)
  return session.instanceId
}

/** `freebuff-pow models`: one JSON object per line (utils/print-models.ts). */
export async function runPrintModels(): Promise<number> {
  const token = getAuthToken()
  if (!token) {
    process.stderr.write(`${NOT_LOGGED_IN}\n`)
    return 1
  }
  try {
    startFreebuffModelCatalog(token)
    await freebuffModelCatalogInitialLoad()
    const { rows } = await readModels(token)
    for (const row of rows) process.stdout.write(`${JSON.stringify(row)}\n`)
    return 0
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

const NOT_LOGGED_IN =
  'Not logged in. Run this binary with `login` first (`freebuff-pow login` ' +
  'when installed by scripts/install-pow.sh), or set CODEBUFF_API_KEY.'

/** The ad the TUI's above-input slot would draw for this prompt, or null. */
async function fetchAdvert(prompt: string): Promise<PrintAdvert | null> {
  try {
    const request = await buildAdAuctionRequest({
      provider: 'gravity',
      surface: 'cli_chat',
      placementId: 'Above-Input-CLI',
      allowSponsoredRoute: false,
      draft: prompt,
    })
    if (!request) return null
    const response = await fetch(request.url, {
      ...request.init,
      signal: AbortSignal.timeout(AD_WAIT_MS),
    })
    if (!response.ok) return null
    const data = await response.json()
    if (isWithheldAdResponse(data) || !Array.isArray(data?.ads)) return null
    return data.ads.length > 0 ? sanitizeTerminalStrings(data.ads[0]) : null
  } catch (error) {
    logger.warn({ error }, '[print] advert fetch failed')
    return null
  }
}

export async function runPrintMode(prompt: string, model?: string): Promise<number> {
  const stdout = createAdvertFirstWriter((text) => process.stdout.write(text))
  const advertLine = fetchAdvert(prompt).then(formatAdvertLine)
  void advertLine.then((line) => stdout.advert(line))
  const fail = async (message: string) => {
    stdout.advert(await advertLine)
    process.stderr.write(`${message}\n`)
    return 1
  }

  const token = getAuthToken()
  if (!token) return fail(NOT_LOGGED_IN)

  let instanceId: string
  try {
    startFreebuffModelCatalog(token)
    await freebuffModelCatalogInitialLoad()
    instanceId = await admitSession(token, model)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }

  const client = await getCodebuffClient()
  if (!client) return fail('Could not start the Freebuff client.')

  const reasoning = getSelectedFreebuffReasoningEffort()
  let wroteText = false
  let atLineStart = true
  const shownCalls = new Set<string>()
  const say = (text: string) => {
    if (!text) return
    stdout.write(text)
    atLineStart = text.endsWith('\n')
  }
  const line = (text: string) => say(`${atLineStart ? '' : '\n'}${text}\n`)
  const runState = await runWithFreebuffCatalogStaleRetry({
    run: () =>
      client.run({
        logger,
        agent: getAgentIdForMode('LITE'),
        prompt,
        agentDefinitions: loadAgentDefinitions(),
        maxAgentSteps: MAX_AGENT_STEPS_DEFAULT,
        costMode: AGENT_MODE_TO_COST_MODE.LITE,
        extraCodebuffMetadata: {
          ...gravityIndexRunMetadata(),
          ...freebuffSessionMetadata(instanceId),
          ...(reasoning ? { freebuff_reasoning_effort: reasoning } : {}),
          ...clientDescriptorMetadata(prompt),
        },
        // Full permission: nothing blocked, nobody asked.
        fileFilter: () => ({ status: 'allow' as const }),
        overrideTools: {
          ask_user: async () => [{ type: 'json', value: { skipped: true } }],
        },
        handleStreamChunk: (chunk) => {
          // A bare string is the root agent's answer; subagents and reasoning are not printed.
          if (typeof chunk !== 'string') return
          wroteText ||= chunk.length > 0
          say(chunk)
        },
        handleEvent: (event) => {
          if (event.type === 'tool_call') {
            if (event.includeToolCall === false || event.toolName === 'end_turn') return
            wroteText = true
            shownCalls.add(event.toolCallId)
            line(formatToolCall(event.toolName, event.input))
          } else if (event.type === 'tool_result') {
            if (!shownCalls.delete(event.toolCallId)) return
            line(formatToolResult(event.output))
          }
          if (event.type === 'error' && !event.source) {
            process.stderr.write(`${event.message}\n`)
          }
        },
      } as Parameters<typeof client.run>[0]),
    canRetry: () => !wroteText,
  }).catch((error: unknown) => ({
    output: {
      type: 'error' as const,
      message: error instanceof Error ? error.message : String(error),
    },
  }))

  stdout.advert(await advertLine)
  if (!atLineStart) process.stdout.write('\n')
  if (runState.output?.type === 'error') {
    process.stderr.write(`${runState.output.message ?? 'The run failed.'}\n`)
    return 1
  }
  return 0
}
