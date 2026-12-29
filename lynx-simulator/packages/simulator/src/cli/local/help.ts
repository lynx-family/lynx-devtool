import type { CommandParser, ParsedCommandContext } from '@lynx-js/lynx-simulator-core';
import type { CliResult } from '../output';

export function getHelpResult(parser: CommandParser, parsed: ParsedCommandContext): CliResult {
  const command = typeof parsed.args.command === 'string' ? parsed.args.command : undefined;
  return {
    ok: true,
    output: command
      ? parser.getHelp(command)
      : parser.getHelp() +
        '\nProject scope: lynx-simulator --project-root <directory> <command> [options]\n' +
        'Local installs default to the consuming package; standalone global installs use the user registry.',
    stdout: 'text',
  };
}

export function getVersionResult(parser: CommandParser): CliResult {
  return {
    ok: true,
    output: parser.getVersion(),
    stdout: 'text',
  };
}
