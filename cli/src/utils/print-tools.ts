/**
 * How `freebuff -p` (print-mode.ts) prints a tool call, so a program reading
 * stdout can tell it from the answer: the call on a line of its own,
 * `→ <tool> <json input>`, then its outcome on one line indented by two
 * spaces: `exit <code>` for a command, `error: <message>` when it failed,
 * otherwise `done`. What a tool printed is not shown.
 */

export function formatToolCall(toolName: string, input: unknown): string {
  return `→ ${toolName} ${JSON.stringify(input ?? {})}`
}

type ToolOutput = { type: string; value?: unknown }

export function formatToolResult(output: readonly ToolOutput[]): string {
  for (const part of output) {
    if (part.type !== 'json' || !part.value || typeof part.value !== 'object') {
      continue
    }
    const value = part.value as Record<string, unknown>
    const error = value.errorMessage ?? value.error
    if (typeof error === 'string' && error) {
      return `  error: ${error.replace(/\s+/g, ' ').trim()}`
    }
    if (typeof value.exitCode === 'number') return `  exit ${value.exitCode}`
  }
  return '  done'
}
