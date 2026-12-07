import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify( execFile );
const runner = fileURLToPath(
	new URL( '../../apps/cli/dist/cli/eval-runner.mjs', import.meta.url )
);

export default class StudioEvalProvider {
	id() {
		return 'studio-agent';
	}

	async callApi( prompt, context, { abortSignal } = {} ) {
		// Promptfoo's built-in exec provider doesn't pass its case timeout signal to execFile.
		abortSignal?.throwIfAborted();
		const { stdout } = await run(
			process.execPath,
			[ runner, prompt, '{}', JSON.stringify( { vars: context?.vars } ) ],
			{ signal: abortSignal, killSignal: 'SIGKILL' }
		);
		return { output: stdout.trim() };
	}
}
