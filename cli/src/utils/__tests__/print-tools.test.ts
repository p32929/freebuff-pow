import { describe, expect, test } from 'bun:test'

import { formatToolCall, formatToolResult } from '../print-tools'

describe('print-mode tool lines', () => {
  test('a call is an arrow, its name and its input as JSON', () => {
    expect(formatToolCall('run_terminal_command', { command: 'ls' })).toBe(
      '→ run_terminal_command {"command":"ls"}',
    )
    expect(formatToolCall('end', undefined)).toBe('→ end {}')
  })

  test('the outcome is one indented line', () => {
    const json = (value: unknown) => [{ type: 'json', value }]
    expect(formatToolResult(json({ stdout: 'a\nb', exitCode: 0 }))).toBe('  exit 0')
    expect(formatToolResult(json({ exitCode: 2 }))).toBe('  exit 2')
    expect(formatToolResult(json({ errorMessage: 'no\nsuch file' }))).toBe(
      '  error: no such file',
    )
    expect(formatToolResult(json({ files: [] }))).toBe('  done')
    expect(formatToolResult([])).toBe('  done')
  })
})
