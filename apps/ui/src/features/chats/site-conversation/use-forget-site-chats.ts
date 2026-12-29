import { useRouter } from '@tanstack/react-router';
import { useForgetSidebarChats } from '@/data/queries/use-sidebar-pins';
import { clearComposerDraft, pendingComposerDraftSlot } from '@/features/composer';

export function useForgetSiteChats( siteId: string ) {
	const router = useRouter();
	const forgetChats = useForgetSidebarChats();
	return async ( ids: Set< string > ) => {
		const match = router.matchRoute(
			{ to: '/sites/$siteId/conversations/$conversationId' },
			{ pending: router.state.status === 'pending' }
		);
		if ( match && match.siteId === siteId && ids.has( match.conversationId ) ) {
			await router.navigate( {
				to: '/sites/$siteId',
				params: { siteId },
				replace: true,
			} );
		}
		for ( const id of ids ) {
			const key = `site-conversation:${ siteId }/${ id }`;
			clearComposerDraft( key );
			const draft = pendingComposerDraftSlot.getSnapshot();
			if ( draft?.draftKey === key ) pendingComposerDraftSlot.clear( draft );
		}
		forgetChats( siteId, ids );
	};
}
