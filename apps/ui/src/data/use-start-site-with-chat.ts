import { useNavigate, useRouter } from '@tanstack/react-router';
import { useStartSite } from '@/data/queries/use-sites';
import { useSessionPreviewActions } from '@/data/use-session-ui';

/** Explicit starts reveal the site’s workspace. */
export function useStartSiteWithChat() {
	const start = useStartSite();
	const preview = useSessionPreviewActions();
	const navigate = useNavigate();
	const router = useRouter();
	const revealPreview = ( siteId: string ) => {
		preview?.setSite( siteId );
		preview?.setOpen( true, { siteId } );
		if ( router.state.location.pathname === `/sites/${ encodeURIComponent( siteId ) }` ) {
			void navigate( { to: '/sites/$siteId/new', params: { siteId } } );
		}
	};
	return {
		...start,
		mutate: ( ...args: Parameters< typeof start.mutate > ) => {
			revealPreview( args[ 0 ] );
			start.mutate( ...args );
		},
		mutateAsync: ( ...args: Parameters< typeof start.mutateAsync > ) => {
			revealPreview( args[ 0 ] );
			return start.mutateAsync( ...args );
		},
	};
}
