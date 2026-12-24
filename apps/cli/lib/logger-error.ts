import { isNetworkError } from '@studio/common/lib/network-utils';

export class LoggerError extends Error {
	previousError?: Error;
	// Machine-readable failure code for analytics classification (see `classifyImportFailure` /
	// `classifyExportFailure`). The message is `__()`-translated display text and unsafe to match on.
	readonly code?: string;
	private errorMessage: string;

	constructor( message: string, previousError?: unknown, code?: string ) {
		super();
		this.name = 'LoggerError';
		this.errorMessage = message;
		this.code = code;

		if ( previousError instanceof Error ) {
			this.previousError = previousError;
		}
	}

	// Sentry reports the cause's stack along with this error's.
	get cause(): Error | undefined {
		return this.previousError;
	}

	// Being offline or closing a prompt isn't a bug, so neither the CLI nor its host reports it.
	get expected(): boolean {
		return isNetworkError( this.previousError ) || this.previousError?.name === 'ExitPromptError';
	}

	get message(): string {
		if ( this.previousError ) {
			return `${ this.errorMessage }: ${ this.previousError.message }`;
		}

		return this.errorMessage;
	}
}

// A failure the user's own setup causes and the message explains, so it is never reported.
export class ExpectedLoggerError extends LoggerError {
	get expected(): boolean {
		return true;
	}
}
