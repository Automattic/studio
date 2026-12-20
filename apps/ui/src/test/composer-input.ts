import { EditorView } from '@codemirror/view';
import { act } from '@testing-library/react';

export function composerEditor( input: HTMLElement ) {
	const editor = EditorView.findFromDOM( input );
	if ( ! editor ) throw new Error( 'Expected a composer input' );
	return editor;
}

export function composerText( input: HTMLElement ) {
	return composerEditor( input ).state.doc.toString();
}

export function setComposerText( input: HTMLElement, text: string ) {
	const editor = composerEditor( input );
	act( () =>
		editor.dispatch( {
			changes: { from: 0, to: editor.state.doc.length, insert: text },
			selection: { anchor: text.length },
		} )
	);
}
