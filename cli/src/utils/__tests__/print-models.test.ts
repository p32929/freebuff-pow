import { describe, expect, test } from 'bun:test'

import { compiledFreebuffModelDirectory } from '../freebuff-model-directory'
import { findPrintModel, printModelRows } from '../print-models'

import type { FreebuffSessionResponse } from '../../types/freebuff-session'

const session = { status: 'none', accessTier: 'full' } as unknown as FreebuffSessionResponse

describe('printModelRows', () => {
  test('lists every picker row with the default marked, and finds one by id or name', () => {
    const rows = printModelRows(compiledFreebuffModelDirectory, session, 'x')
    expect(rows.length).toBeGreaterThan(1)
    expect(rows.filter((r) => r.default)).toHaveLength(0)
    const first = rows[0]!
    const marked = printModelRows(compiledFreebuffModelDirectory, session, first.id)
    expect(marked.filter((r) => r.default).map((r) => r.id)).toEqual([first.id])
    // Off the meter nothing is priced, and an open row is startable.
    expect(first.hours).toBeNull()
    expect(findPrintModel(rows, first.id.toUpperCase())?.id).toBe(first.id)
    expect(findPrintModel(rows, first.name.toLowerCase())?.id).toBe(first.id)
    expect(findPrintModel(rows, 'no-such-model')).toBeUndefined()
  })
})
