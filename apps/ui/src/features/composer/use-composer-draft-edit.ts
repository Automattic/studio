import { useEffect, useRef, useState } from 'react';
import { saveComposerDraft, type ComposerDraft } from './draft-store';

export interface ComposerDraftEdit {
	draft: ComposerDraft;
	hasAnnotationComments?: boolean;
	onSave: ( draft: ComposerDraft ) => void;
	onClose: () => void;
}

interface DraftEditSession extends ComposerDraftEdit {
	originalDraft: ComposerDraft;
}

export function useComposerDraftEdit( draftKey: string | undefined ) {
	const [ session, setSession ] = useState< DraftEditSession >();
	const sessionRef = useRef< DraftEditSession >( undefined );

	useEffect( () => {
		return () => {
			const current = sessionRef.current;
			if ( current ) {
				saveComposerDraft( draftKey, current.originalDraft );
				current.onClose();
			}
		};
	}, [ draftKey ] );

	return {
		editing: !! session,
		hasAnnotationComments: session?.hasAnnotationComments,
		originalDraft: session?.originalDraft,
		begin( draft: ComposerDraft, edit: ComposerDraftEdit ) {
			const previous = sessionRef.current;
			previous?.onClose();
			const next = { ...edit, originalDraft: previous?.originalDraft ?? draft };
			sessionRef.current = next;
			setSession( next );
		},
		finish( draft?: ComposerDraft ) {
			const current = sessionRef.current;
			if ( ! current ) return;
			if ( draft ) current.onSave( draft );
			sessionRef.current = undefined;
			setSession( undefined );
			saveComposerDraft( draftKey, current.originalDraft );
			current.onClose();
			return current.originalDraft;
		},
	};
}
