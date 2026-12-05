import fs from 'fs'
import os from 'os'
import path from 'path'

import { expect, test } from 'bun:test'

import { applyMcpConfigFile } from '../local-agent-registry'

test('--mcp-config file: stdio and http entries load, a bad file loads none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpcfg-'))
  const ok = path.join(dir, 'ok.json')
  fs.writeFileSync(
    ok,
    JSON.stringify({
      mcpServers: {
        a: { type: 'http', url: 'http://127.0.0.1:1/mcp?chat=1', headers: { Authorization: 'Bearer t' } },
        b: { command: 'node', args: ['x.js'], env: {} },
      },
    }),
  )
  expect(applyMcpConfigFile(ok).sort()).toEqual(['a', 'b'])
  const bad = path.join(dir, 'bad.json')
  fs.writeFileSync(bad, '{nope')
  expect(applyMcpConfigFile(bad)).toEqual([])
})
