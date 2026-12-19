import { session, type IpcMainInvokeEvent } from 'electron';
import {
	LIVE_PREVIEW_SIGNED_IN,
	signInLivePreview as mintLivePreviewSignIn,
	type LivePreviewSignIn,
} from '@studio/common/sites/live-preview-sign-in';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';

export const SITE_PREVIEW_PARTITION = 'persist:site-preview';

export async function applyLivePreviewCookies( signIn: LivePreviewSignIn ) {
	const previewSession = session.fromPartition( SITE_PREVIEW_PARTITION );
	const secure = signIn.url.startsWith( 'https:' );
	for ( const cookie of signIn.cookies ) {
		await previewSession.cookies.set( {
			url: signIn.url,
			name: cookie.name,
			value: cookie.value,
			path: cookie.path,
			secure,
			httpOnly: true,
			expirationDate: cookie.expiration,
		} );
	}
}

export async function signInLivePreview(
	_event: IpcMainInvokeEvent,
	siteId: string
): Promise< string | null > {
	const signIn = await mintLivePreviewSignIn( executeCliCommand, siteId );
	if ( ! signIn ) {
		return null;
	}
	await applyLivePreviewCookies( signIn );
	return LIVE_PREVIEW_SIGNED_IN;
}
