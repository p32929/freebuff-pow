/**
 * The advert line of `freebuff -p` (print-mode.ts). Its own module, with no
 * imports, so the rule it carries is cheap to test: the advert is the FIRST
 * line of stdout, whatever the run streams before the auction answers.
 */

export type PrintAdvert = { title?: string; adText?: string; url?: string }

export const NO_ADVERT_LINE = '[Advert: no advert was available for this run]'

/** `[Advert: <title> - <text> (<url>)]` on one line, or {@link NO_ADVERT_LINE}. */
export function formatAdvertLine(ad: PrintAdvert | null | undefined): string {
  const oneLine = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
  const title = oneLine(ad?.title)
  const text = oneLine(ad?.adText)
  const url = oneLine(ad?.url)
  const body = [title, text && text !== title ? text : ''].filter(Boolean).join(' - ')
  if (!body) return NO_ADVERT_LINE
  return `[Advert: ${body}${url ? ` (${url})` : ''}]`
}

/**
 * A writer that holds everything written to it until the advert line is out,
 * so the run can stream while the auction is still in flight.
 */
export function createAdvertFirstWriter(out: (text: string) => void) {
  let advertOut = false
  let held = ''
  return {
    write(text: string) {
      if (advertOut) out(text)
      else held += text
    },
    /** Write the advert line, then whatever was held. Only the first call counts. */
    advert(line: string) {
      if (advertOut) return
      advertOut = true
      out(`${line}\n${held}`)
      held = ''
    },
  }
}
