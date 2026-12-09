import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { useCallback, useLayoutEffect, useReducer } from 'react';
import { useConnector } from '@/data/core';
import type { WorkspaceLayout } from '@studio/common/types/workspace-layout';

interface LayoutState {
	layout: WorkspaceLayout;
	narrow: boolean;
	siteId?: string;
}

type LayoutUpdate = () => void | Promise< unknown >;

// The layout the dashboard last committed, and the user's change to it still being measured.
// One dashboard is mounted at a time, and anything can change its layout.
let current: LayoutState | null = null;
let pending: ( LayoutState & { ready: boolean } ) | null = null;
let flush: () => void = () => {};

/**
 * Runs a layout change, and records the layout it ends in when the user asked for it. A change
 * for a site other than the one on show runs untracked.
 */
export function runLayoutTransition(
	update: LayoutUpdate,
	userInitiated = false,
	siteId?: string
) {
	if ( ! current || ( siteId && siteId !== current.siteId ) ) {
		void update();
		return;
	}
	if ( ! userInitiated ) {
		pending = null;
		void update();
		return;
	}
	// Measure the committed result, including navigation from a site's home view.
	const transition = { ...( pending ?? current ), ready: false };
	pending = transition;
	const complete = () => {
		if ( pending !== transition ) return;
		transition.ready = true;
		flush();
	};
	try {
		const result = update();
		if ( result ) {
			void result.then( complete, () => {
				if ( pending === transition ) pending = null;
			} );
		} else complete();
	} catch ( error ) {
		pending = null;
		throw error;
	}
}

export function useUserWorkspaceLayoutTransition( siteId?: string ) {
	return useCallback(
		( update: LayoutUpdate, targetSiteId = siteId ) => {
			if ( targetSiteId ) runLayoutTransition( update, true, targetSiteId );
			else void update();
		},
		[ siteId ]
	);
}

/** The dashboard reports the layout it committed. */
export function useWorkspaceLayoutTracks( state: LayoutState ) {
	const connector = useConnector();
	const [ , rerender ] = useReducer( ( value: number ) => value + 1, 0 );

	useLayoutEffect( () => {
		current = state;
		const transition = pending;
		if ( ! transition ) return;
		if ( transition.siteId !== state.siteId || transition.narrow !== state.narrow ) {
			pending = null;
			return;
		}
		if ( ! transition.ready ) return;
		pending = null;
		if ( transition.layout === state.layout ) return;
		try {
			void connector
				.trackEvent(
					TRACKS_EVENTS.WORKSPACE_LAYOUT_CHANGED,
					{ layout: state.layout },
					state.siteId
				)
				.catch( () => undefined );
		} catch {
			// Layout controls must work even when telemetry is unavailable.
		}
	} );
	useLayoutEffect( () => {
		flush = rerender;
		return () => {
			current = null;
			pending = null;
		};
	}, [] );
	return runLayoutTransition;
}
