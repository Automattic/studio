import { useEffect, useRef, useState } from 'react';

// Long enough that a typing burst lands as one write, short enough that the
// save still feels immediate when the user pauses.
const SAVE_DEBOUNCE_MS = 800;

type Save = ( change: { content: string; editSession?: { previousContent: string } } ) => void;

/** A text that saves itself as the user types. `saved` is undefined while it loads. */
export function useAutosavedText( saved: string | undefined, save: Save ) {
	const [ edits, setEdits ] = useState< string | null >( null );

	const content = edits ?? saved ?? '';
	const isDirty = saved !== undefined && content !== saved;

	const pending = useRef< string | null >( null );
	// Latest content, and the value this visit started from.
	const latest = useRef< string | null >( null );
	const sessionStart = useRef< string | null >( null );
	// Read through a ref so the cleanup below can run on unmount only.
	const saveRef = useRef( save );

	useEffect( () => {
		saveRef.current = save;
	}, [ save ] );

	useEffect( () => {
		if ( sessionStart.current === null && saved !== undefined ) {
			sessionStart.current = saved;
		}
	}, [ saved ] );

	useEffect( () => {
		pending.current = isDirty ? content : null;
		latest.current = content;
		if ( ! isDirty ) {
			return;
		}
		const timer = setTimeout( () => {
			pending.current = null;
			save( { content } );
		}, SAVE_DEBOUNCE_MS );
		return () => clearTimeout( timer );
	}, [ content, isDirty, save ] );

	// Leaving the tab ends the edit session: flush any un-written keystrokes and pass the value it
	// started from, so the change counts once rather than once per typing pause. No deps — this must
	// run on unmount only, or an edit would be reported twice.
	useEffect(
		() => () => {
			const previousContent = sessionStart.current;
			if ( previousContent === null || latest.current === null ) {
				return;
			}
			if ( pending.current === null && latest.current === previousContent ) {
				return;
			}
			sessionStart.current = latest.current;
			saveRef.current( { content: latest.current, editSession: { previousContent } } );
		},
		[]
	);

	return { content, setContent: setEdits };
}
