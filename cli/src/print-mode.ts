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
 * SESSION. Free mode needs an admitted session (an hour on one model). The
 * claim is kept in `print-session.json` and reused while it is active, so a
 * series of `-p` runs spends one session, not one each. Admission only goes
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
import { formatToolCall, formatToolResult } from './utils/print-tools'

const AD_WAIT_MS = 8_000

const sessionFile = () => path.join(getConfigDir(), 'print-session.json')

function readSavedClaim(): string | undefined {
  try {
    const saved = JSON.parse(fs.readFileSync(sessionFile(), 'utf8'))
    return typeof saved?.instanceId === 'string' ? saved.instanceId : undefined
  } catch {
    return undefined
  }
}

/** The instance id of an active session, admitting one if needed. Throws a user-facing message. */
async function admitSession(token: string): Promise<string> {
  const saved = readSavedClaim()
  const instanceId = saved ?? newFreebuffCliInstanceId()
  let session = await callFreebuffSession('GET', token, {
    instanceId,
    multiSession: true,
  })
  if (session.status === 'active' && session.instanceId === instanceId) {
    useFreebuffModelStore.getState().setSelectedModel(session.model)
    return instanceId
  }
  if (session.status === 'banned' || session.status === 'country_blocked') {
    throw new Error(freebuffAdmissionNotice(session) ?? session.status)
  }

  const { hasExplicitPick, selectedModel } = useFreebuffModelStore.getState()
  const model = resolveFreebuffModelPickForSession(
    hasExplicitPick ? selectedModel : freebuffDefaultModelForSession(session),
    session,
  )
  const intent = freebucksRowIntent(freebucksOf(session), model, undefined)
  if (intent.kind !== 'allow') {
    throw new Error(
      `Starting a session on ${model} would spend hours from your balance or needs a plan. ` +
        'Print mode never spends without asking: start it once in the interactive freebuff, or pick a free model there.',
    )
  }
  // A claim that is no longer active is single-use: admit on a fresh one.
  const claim = saved ? newFreebuffCliInstanceId() : instanceId
  session = await callFreebuffSession('POST', token, {
    instanceId: claim,
    multiSession: true,
    model,
  })
  if (session.status !== 'active') {
    throw new Error(
      freebuffAdmissionNotice(session) ??
        `Freebuff did not start a session (${session.status}).`,
    )
  }
  fs.writeFileSync(
    sessionFile(),
    JSON.stringify({ instanceId: session.instanceId, model: session.model }),
    { mode: 0o600 },
  )
  useFreebuffModelStore.getState().setSelectedModel(session.model)
  return session.instanceId
}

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

export async function runPrintMode(prompt: string): Promise<number> {
  const stdout = createAdvertFirstWriter((text) => process.stdout.write(text))
  const advertLine = fetchAdvert(prompt).then(formatAdvertLine)
  void advertLine.then((line) => stdout.advert(line))
  const fail = async (message: string) => {
    stdout.advert(await advertLine)
    process.stderr.write(`${message}\n`)
    return 1
  }

  const token = getAuthToken()
  if (!token) {
    return fail(
      'Not logged in. Run this binary with `login` first (`freebuff-pow login` ' +
        'when installed by scripts/install-pow.sh), or set CODEBUFF_API_KEY.',
    )
  }

  let instanceId: string
  try {
    startFreebuffModelCatalog(token)
    await freebuffModelCatalogInitialLoad()
    instanceId = await admitSession(token)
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
