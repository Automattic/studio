import type { BashSpawnHook } from '@earendil-works/pi-coding-agent';

// A Mac and most Linux systems have `python3` and no `python`, which some models call first and
// lose a step on. Where that is so, `python` runs `python3` in the commands the model writes.
const PYTHON_FALLBACK =
	'command -v python >/dev/null 2>&1 || ! command -v python3 >/dev/null 2>&1 || python() { python3 "$@"; }';

export const aliasPythonInShell: BashSpawnHook = ( context ) =>
	process.platform === 'win32'
		? context
		: { ...context, command: `${ PYTHON_FALLBACK }\n${ context.command }` };
