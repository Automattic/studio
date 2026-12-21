import {
	DESIGN_SYSTEM_PREVIEW_PATH,
	isStudioChatArtifactData,
	type StudioChatArtifactData,
} from '@studio/agent/protocol/chat-artifacts';
import { useEffect } from 'react';
import { useConnector } from '@/data/core';
import { useSessionUIDispatch } from '@/data/use-session-ui';

// Bridge from the chat event stream to SessionUI state. Add a new agent → UI
// behavior by handling its event type here and dispatching the matching
// action defined in `use-session-ui`.
export function useSessionCommands(
	sessionId: string | undefined,
	siteId: string | undefined
): void {
	const connector = useConnector();
	const dispatch = useSessionUIDispatch();

	useEffect( () => {
		return connector.onAgentEvent( ( payload ) => {
			if ( payload.sessionId !== sessionId ) return;
			const event = payload.event;
			// The host signals when the preview should pick up site changes.
			if ( event.type === 'preview.reload' ) {
				dispatch( { type: 'preview/reload' } );
				return;
			}
			if ( event.type === 'chat.artifact' && isStudioChatArtifactData( event.artifact ) ) {
				const previewPath = getSitePreviewArtifactPath( event.artifact, siteId );
				// A design system change shows a button in the chat instead: jumping
				// away from the front end hides what the change looks like on the site.
				if ( previewPath && previewPath !== DESIGN_SYSTEM_PREVIEW_PATH ) {
					dispatch( { type: 'preview/navigate', path: previewPath } );
				}
			}
		} );
	}, [ connector, sessionId, siteId, dispatch ] );
}

function getSitePreviewArtifactPath(
	artifact: StudioChatArtifactData,
	siteId: string | undefined
): string | null {
	const widget = artifact.widgets.find(
		( candidate ) =>
			candidate.type === 'site-preview' &&
			( candidate.widgetProps.siteId === undefined || candidate.widgetProps.siteId === siteId ) &&
			typeof candidate.widgetProps.path === 'string'
	);
	return typeof widget?.widgetProps.path === 'string' ? widget.widgetProps.path : null;
}
