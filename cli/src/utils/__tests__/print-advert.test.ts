import { describe, expect, test } from 'bun:test'

import {
  createAdvertFirstWriter,
  formatAdvertLine,
  NO_ADVERT_LINE,
} from '../print-advert'

// Money: `freebuff -p` must show the advert, first, and never invent one.
describe('print-mode advert line', () => {
  test('formats the served ad on one line', () => {
    expect(
      formatAdvertLine({
        title: 'Acme DB',
        adText: 'Postgres in\n one click',
        url: 'https://acme.dev',
      }),
    ).toBe('[Advert: Acme DB - Postgres in one click (https://acme.dev)]')
  })

  test('says so when there is no ad, rather than inventing text', () => {
    expect(formatAdvertLine(null)).toBe(NO_ADVERT_LINE)
    expect(formatAdvertLine({ title: ' ', adText: '' })).toBe(NO_ADVERT_LINE)
  })

  test('the advert is the first line even when the answer streams first', () => {
    let out = ''
    const writer = createAdvertFirstWriter((text) => (out += text))
    writer.write('Hello')
    writer.write(' world')
    expect(out).toBe('')
    writer.advert('[Advert: A]')
    writer.write('!')
    writer.advert('[Advert: second call ignored]')
    expect(out).toBe('[Advert: A]\nHello world!')
  })
})
