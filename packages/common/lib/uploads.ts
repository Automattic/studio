import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Where to save a file a UI holds only in memory (a browser upload, pasted text), so that
// path-based operations can read it. `path.basename` keeps the untrusted name inside its own
// temp directory, and the extension is kept so readers can infer the type.
export function createUploadPath( rawName: string ): { path: string; directory: string } {
	const directory = mkdtempSync( path.join( os.tmpdir(), 'studio-upload-' ) );
	return { path: path.join( directory, path.basename( rawName ) || 'upload' ), directory };
}
