// The SSH client, a WebAssembly module the service serves next to the app.
export interface SshClient {
	exec(
		command: string,
		options?: { stdin?: Uint8Array; onStdout?( chunk: Uint8Array ): void; signal?: AbortSignal }
	): Promise< { exitCode: number; stdout: Uint8Array; stderr: Uint8Array } >;
	// A command that stays, taking what `write` sends as its stdin. A client the service served
	// before it had these two has neither.
	start?(
		command: string,
		io: { onOutput( chunk: Uint8Array ): void; onEnd(): void }
	): Promise< { write( data: Uint8Array ): void; close(): void } >;
	// Settles when the connection ends.
	closed?: Promise< void >;
	close(): void;
}
export interface SshModule {
	connect( options: {
		url: string;
		user: string;
		hostKey: string;
		publicKey: Uint8Array;
		sign( data: Uint8Array ): Promise< Uint8Array >;
	} ): Promise< SshClient >;
}

export function loadSshClient(): Promise< SshModule > {
	return import( /* @vite-ignore */ `${ location.origin }/ssh/studio-ssh.js` );
}
