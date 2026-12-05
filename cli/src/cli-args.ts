import { createRequire } from 'module'

import { Argument, Command } from 'commander'

import { IS_FREEBUFF, type AgentMode } from './utils/constants'
import { getCliEnv } from './utils/env'

const require = createRequire(import.meta.url)

export type ParsedArgs = {
  initialPrompt: string | null
  command?: string
  agent?: string
  clearLogs: boolean
  continue: boolean
  continueId?: string | null
  cwd?: string
  initialMode?: AgentMode
  /** Load repository `.agents` content without the trust prompt (CI opt-in). */
  trustAgents: boolean
  /**
   * Freebuff `-p/--print <prompt>`: run that one prompt without the TUI, print
   * the answer on stdout and exit. Fully permissive (see print-mode.ts).
   */
  printPrompt?: string
  /** Freebuff `-m/--model <id>`: the model `-p` runs on (see `models`). */
  printModel?: string
  /** Freebuff `-p --mcp-config <file>`: the MCP servers (Claude Code mcp.json format) for that run. */
  mcpConfigPath?: string
}

export function loadPackageVersion(): string {
  const env = getCliEnv()
  if (env.CODEBUFF_CLI_VERSION) {
    return env.CODEBUFF_CLI_VERSION
  }

  try {
    const pkg = require('../package.json') as { version?: string }
    if (pkg.version) {
      return pkg.version
    }
  } catch {
    // Continue to dev fallback
  }

  return 'dev'
}

export function parseArgs({
  argv = process.argv,
  isFreebuff = IS_FREEBUFF,
  version = loadPackageVersion(),
}: {
  argv?: string[]
  isFreebuff?: boolean
  version?: string
} = {}): ParsedArgs {
  const program = new Command()

  if (isFreebuff) {
    // Freebuff: simplified CLI - no prompt args, no agent override, no clear-logs
    program
      .name('freebuff')
      .description('Freebuff - Free AI coding assistant')
      .version(version, '-v, --version', 'Print the CLI version')
      .option(
        '--continue [conversation-id]',
        'Continue from a previous conversation (optionally specify a conversation id)',
      )
      .option(
        '--cwd <directory>',
        'Set the working directory (default: current directory)',
      )
      .option(
        '--trust-agents',
        "Load this repository's .agents files and mcp.json without asking (for CI)",
      )
      .option(
        '-p, --print <prompt>',
        'Run one prompt without the interactive screen and print the answer. ' +
          'FULL PERMISSION: commands run with no approval, no sandbox and no ' +
          'blocked files, and .agents files load as with --trust-agents. ' +
          'The first output line is the advert: [Advert: ...]',
      )
      .option(
        '-m, --model <id>',
        'With -p: the model to run on, by id or name as `models` lists them ' +
          '(default: the one Freebuff would pick)',
      )
      .option(
        '--mcp-config <file>',
        'With -p: start exactly the MCP servers in this Claude Code format JSON ' +
          'file ({"mcpServers": {...}}, stdio and http) for this run',
      )
      .addArgument(
        new Argument('[command]', 'Command to run: login, doctor, models (list the models as JSON lines), or /import to review your local setup').choices(['login', 'doctor', 'models', '/import']),
      )
      .helpOption('-h, --help', 'Show this help message')
  } else {
    // Codebuff: full CLI with all options
    program
      .name('codebuff')
      .description('Codebuff CLI - AI-powered coding assistant')
      .version(version, '-v, --version', 'Print the CLI version')
      .option(
        '--agent <agent-id>',
        'Run a specific agent id (skips loading local .agents overrides)',
      )
      .option(
        '--clear-logs',
        'Remove any existing CLI log files before starting',
      )
      .option(
        '--continue [conversation-id]',
        'Continue from a previous conversation (optionally specify a conversation id)',
      )
      .option(
        '--cwd <directory>',
        'Set the working directory (default: current directory)',
      )
      .option(
        '--trust-agents',
        "Load this repository's .agents files and mcp.json without asking (for CI)",
      )
      .option('--lite', 'Start in LITE mode')
      .option('--free', 'Start in LITE mode (deprecated alias)')
      .option('--max', 'Start in MAX mode')
      .option('--plan', 'Start in PLAN mode')
      .addHelpText(
        'after',
        '\nCommands:\n  login                          Log in to your account\n  publish                        Publish agents to the registry\n  doctor                         Check this computer for common problems',
      )
      .helpOption('-h, --help', 'Show this help message')
      .argument('[prompt...]', 'Initial prompt to send to the agent')
      .allowExcessArguments(true)
  }

  program.parse(argv)

  const options = program.opts()
  const args = program.args

  const continueFlag = options.continue

  // Determine initial mode from flags (last flag wins if multiple specified)
  // Freebuff always uses LITE mode
  let initialMode: AgentMode | undefined
  if (isFreebuff) {
    initialMode = 'LITE'
  } else {
    if (options.free || options.lite) initialMode = 'LITE'
    if (options.max) initialMode = 'MAX'
    if (options.plan) initialMode = 'PLAN'
  }

  return {
    initialPrompt: !isFreebuff && args.length > 0 ? args.join(' ') : null,
    command: args[0],
    agent: options.agent,
    clearLogs: options.clearLogs || false,
    continue: Boolean(continueFlag),
    continueId:
      typeof continueFlag === 'string' && continueFlag.trim().length > 0
        ? continueFlag.trim()
        : null,
    cwd: options.cwd,
    initialMode,
    trustAgents: Boolean(options.trustAgents),
    ...(isFreebuff && typeof options.print === 'string'
      ? { printPrompt: options.print }
      : {}),
    ...(isFreebuff && typeof options.model === 'string'
      ? { printModel: options.model }
      : {}),
    ...(isFreebuff && typeof options.mcpConfig === 'string'
      ? { mcpConfigPath: options.mcpConfig }
      : {}),
  }
}
