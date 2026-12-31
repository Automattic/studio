import {
	TRACKS_EVENTS,
	type TracksEventName,
	type TracksProps,
	type TracksSiteCreateFlowType,
} from '@studio/common/lib/record-tracks-event';
import { useEffect, useRef } from 'react';
import { useConnector } from '@/data/core';
import { getComposerDraft } from '@/features/composer';
import type { Connector } from '@/data/core';
import type { SetupSource } from './context';

type AddSiteView =
	| { name: 'gallery'; useCase?: string }
	| { name: 'details' }
	| { name: 'setup' }
	| { name: 'connect' }
	| { name: 'import' };

export function trackAddSiteEvent(
	connector: Pick< Connector, 'trackEvent' >,
	event: TracksEventName,
	props?: TracksProps
) {
	void connector.trackEvent( event, props ).catch( () => undefined );
}

export function useTrackWhenVisible( active: boolean, key: string, record: () => void ) {
	const seen = useRef< string | null >( null );
	useEffect( () => {
		if ( ! active ) {
			seen.current = null;
			return;
		}
		if ( seen.current === key ) return;
		seen.current = key;
		record();
	}, [ active, key, record ] );
}

export function useAddSitePathViewed( active: boolean, flowType: TracksSiteCreateFlowType | null ) {
	const connector = useConnector();
	useTrackWhenVisible( active && !! flowType, flowType ?? '', () => {
		if ( ! flowType ) return;
		trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_PATH_VIEWED, { flow_type: flowType } );
	} );
}

// The tab or start path showing in Add site, using the same `flow_type` values as
// `studio_site_created` where they overlap. Prompt text is never returned.
export function getAddSiteFlowType( {
	view,
	source,
	briefDraftKey,
}: {
	view: AddSiteView;
	source: SetupSource;
	briefDraftKey: string;
} ): TracksSiteCreateFlowType {
	if ( view.name === 'import' ) return 'import';
	if ( view.name === 'connect' ) return 'sync';
	if ( view.name === 'details' ) return 'blueprint';
	if ( view.name === 'gallery' ) return view.useCase ? 'blueprint' : 'new';
	if ( source.type === 'import' || source.type === 'folder' ) return 'import';
	if ( source.type === 'connect' ) return 'sync';
	if ( source.type === 'static' ) return 'static_site_import';
	const draft = getComposerDraft( briefDraftKey );
	if ( draft.text.trim() || draft.attachments.length ) return 'ai';
	if ( source.type === 'blueprint' ) return 'blueprint';
	return 'new';
}

export function getAddSitePathView(
	view: AddSiteView,
	source: SetupSource
): TracksSiteCreateFlowType | null {
	if ( view.name === 'import' ) return 'import';
	if ( view.name === 'connect' ) return 'sync';
	if ( view.name === 'setup' && source.type === 'blank' ) return 'new';
	if ( view.name === 'gallery' && ! view.useCase ) return 'new';
	return null;
}
