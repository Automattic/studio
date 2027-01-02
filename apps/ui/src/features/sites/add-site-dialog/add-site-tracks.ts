import {
	TRACKS_EVENTS,
	type TracksEventName,
	type TracksProps,
	type TracksSiteCreateFlowType,
} from '@studio/common/lib/record-tracks-event';
import { useLocation } from '@tanstack/react-router';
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
function getAddSiteFlowType( {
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

function getAddSitePathView(
	view: AddSiteView,
	source: SetupSource
): TracksSiteCreateFlowType | null {
	if ( view.name === 'import' ) return 'import';
	if ( view.name === 'connect' ) return 'sync';
	if ( view.name === 'setup' && source.type === 'blank' ) return 'new';
	if ( view.name === 'gallery' && ! view.useCase ) return 'new';
	return null;
}

export function useAddSiteVisit( {
	open,
	visible,
	created,
	view,
	source,
	briefDraftKey,
}: {
	open: boolean;
	visible: boolean;
	created: boolean;
	view: AddSiteView;
	source: SetupSource;
	briefDraftKey: string;
} ) {
	const connector = useConnector();
	useEffect( () => {
		if ( source.type === 'folder' ) {
			trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_PATH_SELECTED, { flow_type: 'import' } );
		}
	}, [ connector, source ] );
	const entry = useLocation( { select: ( location ) => location.state.addSiteEntry } );
	const visit = useRef< {
		entryPoint: string;
		created: boolean;
		flow: () => TracksSiteCreateFlowType;
	} | null >( null );
	useEffect( () => {
		if ( ! open ) {
			const last = visit.current;
			visit.current = null;
			if ( last && ! last.created && ! created ) {
				trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_CLOSED, {
					entry_point: last.entryPoint,
					flow_type: last.flow(),
				} );
			}
			return;
		}
		if ( ! visible ) return;
		// Read the latest composer draft on dismissal, before the dialog clears it.
		const flow = () => getAddSiteFlowType( { view, source, briefDraftKey } );
		if ( ! visit.current ) {
			const entryPoint = entry ?? 'other';
			visit.current = { entryPoint, created, flow };
			trackAddSiteEvent( connector, TRACKS_EVENTS.ADD_SITE_DIALOG_OPENED, {
				entry_point: entryPoint,
			} );
		} else {
			visit.current.flow = flow;
			visit.current.created ||= created;
		}
	}, [ connector, open, visible, entry, created, view, source, briefDraftKey ] );
	useAddSitePathViewed( visible, getAddSitePathView( view, source ) );
	return () => {
		if ( visit.current ) visit.current.created = true;
	};
}
