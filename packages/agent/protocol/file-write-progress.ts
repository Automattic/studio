import { __, sprintf } from '@wordpress/i18n';

// A file the model has not finished writing: the last block of an assistant
// message that is still streaming, read from its partial arguments.
export interface StreamingFileWrite {
	toolCallId: string;
	tool: 'Write' | 'Edit';
	path: string;
	// Characters of new file text written so far.
	size: number;
}

export function getStreamingFileWrite( message: unknown ): StreamingFileWrite | null {
	const content = ( message as { content?: unknown } | null )?.content;
	if ( ! Array.isArray( content ) ) {
		return null;
	}
	const block = content[ content.length - 1 ] as
		| { type?: string; id?: string; name?: string; arguments?: Record< string, unknown > }
		| undefined;
	if ( block?.type !== 'toolCall' || ( block.name !== 'Write' && block.name !== 'Edit' ) ) {
		return null;
	}
	const { path, content: text, edits } = block.arguments ?? {};
	// The path is complete once the text after it has started.
	if ( typeof path !== 'string' || ! path ) {
		return null;
	}
	let size: number;
	if ( block.name === 'Write' ) {
		if ( typeof text !== 'string' ) {
			return null;
		}
		size = text.length;
	} else {
		if ( ! Array.isArray( edits ) ) {
			return null;
		}
		size = edits.reduce( ( total: number, edit: unknown ) => {
			const newText = ( edit as { newText?: unknown } | null )?.newText;
			return total + ( typeof newText === 'string' ? newText.length : 0 );
		}, 0 );
	}
	return { toolCallId: block.id ?? '', tool: block.name, path, size };
}

// What the chat and the terminal show while the file is written.
export function getFileWriteProgressLabel( { tool, path, size }: StreamingFileWrite ): string {
	const name = path.split( /[\\/]/ ).filter( Boolean ).pop() ?? path;
	const kilobytes = Math.floor( size / 1024 );
	if ( kilobytes < 1 ) {
		return tool === 'Write'
			? /* translators: %s: a file name, e.g. "style.css". */
			  sprintf( __( 'Writing %s' ), name )
			: /* translators: %s: a file name, e.g. "style.css". */
			  sprintf( __( 'Editing %s' ), name );
	}
	return tool === 'Write'
		? /* translators: 1: a file name, e.g. "style.css", 2: how much of it is written so far, in kilobytes. */
		  sprintf( __( 'Writing %1$s (%2$d KB)' ), name, kilobytes )
		: /* translators: 1: a file name, e.g. "style.css", 2: how much new text is written so far, in kilobytes. */
		  sprintf( __( 'Editing %1$s (%2$d KB)' ), name, kilobytes );
}
