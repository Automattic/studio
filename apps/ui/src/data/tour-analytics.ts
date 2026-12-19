import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { useCallback, useEffect, useRef } from 'react';
import { useConnector } from '@/data/core';
import type { Connector, TourProgress } from '@/data/core';

// Bump the version whenever the steps or their order change. Optional tips keep
// their positions even on paths that skip them.
const TOUR_VERSION = '1';
const TOUR_STEPS = [
	'intro',
	'create',
	'create-design',
	'create-blueprint',
	'composer',
	'wpcom-connect',
	'annotate',
	'annotate-tools',
	'annotation-context',
	'publish',
	'more-sites',
] as const;
type TourStep = ( typeof TOUR_STEPS )[ number ];
type Outcome =
	| 'completed'
	| 'skipped'
	| TourStep
	| 'annotating'
	| 'paused'
	| 'resumed'
	| 'abandoned';

function createAttempt( connector: Connector, source: 'automatic' | 'replay' ) {
	const id = crypto.randomUUID();
	const views = new Map< string, number >();
	let current: { step: TourStep; variant: string } | undefined;

	function context( step: TourStep, variant: string ) {
		return {
			tour_version: TOUR_VERSION,
			attempt_id: id,
			source,
			step,
			step_index: TOUR_STEPS.indexOf( step ) + 1,
			step_count: TOUR_STEPS.length,
			variant,
		};
	}

	function finish() {
		current = undefined;
	}

	function action( step: TourStep, variant: string, name: string, outcome?: Outcome ) {
		if ( outcome === 'completed' || outcome === 'skipped' || outcome === 'abandoned' ) finish();
		const viewedAt = views.get( `${ step }:${ variant }` );
		void connector
			.trackEvent( TRACKS_EVENTS.TOUR_ACTION, {
				...context( step, variant ),
				action: name,
				...( outcome ? { outcome } : {} ),
				...( viewedAt === undefined ? {} : { elapsed_ms: Date.now() - viewedAt } ),
			} )
			.catch( () => undefined );
	}

	return {
		action,
		finish,
		view( step: TourStep, variant: string ) {
			current = { step, variant };
			views.set( `${ step }:${ variant }`, Date.now() );
			void connector
				.trackEvent( TRACKS_EVENTS.TOUR_STEP_VIEWED, context( step, variant ) )
				.catch( () => undefined );
		},
		abandon() {
			if ( current ) action( current.step, current.variant, 'abandon', 'abandoned' );
		},
	};
}

const attempts = new WeakMap< Connector, ReturnType< typeof createAttempt > >();

function getAttempt( connector: Connector ) {
	let attempt = attempts.get( connector );
	if ( ! attempt ) {
		attempt = createAttempt( connector, 'automatic' );
		attempts.set( connector, attempt );
	}
	return attempt;
}

export function abandonTour( connector: Connector ) {
	attempts.get( connector )?.abandon();
	attempts.delete( connector );
}

export function restartTourTracking( connector: Connector ) {
	abandonTour( connector );
	attempts.set( connector, createAttempt( connector, 'replay' ) );
}

// Only the workspace owns the attempt. The creation dialog and Settings can
// unmount while the same tour continues in another part of the app.
export function useTourLifecycle(
	inSiteDialog: boolean,
	step: TourProgress[ 'step' ],
	leftCreation: boolean
) {
	const connector = useConnector();
	useEffect( () => {
		if ( inSiteDialog ) return;
		const leave = () => abandonTour( connector );
		window.addEventListener( 'pagehide', leave );
		return () => {
			window.removeEventListener( 'pagehide', leave );
			leave();
		};
	}, [ connector, inSiteDialog ] );

	useEffect( () => {
		if ( inSiteDialog ) return;
		if ( step === 'completed' || step === 'skipped' ) {
			attempts.get( connector )?.finish();
		} else if ( ! step || step === 'ineligible' || leftCreation ) {
			abandonTour( connector );
		}
	}, [ connector, inSiteDialog, step, leftCreation ] );
}

export function useTourTracking(
	target: TourStep | TourProgress[ 'step' ],
	visible: boolean,
	variant = 'default'
) {
	const connector = useConnector();
	const attempt = getAttempt( connector );
	const step =
		target === 'completed' || target === 'skipped' || target === 'ineligible'
			? undefined
			: target === 'share' || target === 'try-chat'
			? 'publish'
			: target;
	const track = useCallback(
		( action: string, outcome?: Outcome ) => {
			if ( step ) attempt.action( step, variant, action, outcome );
		},
		[ attempt, step, variant ]
	);
	const shown = useRef< typeof track | undefined >( undefined );
	useEffect( () => {
		if ( ! visible || ! step ) {
			shown.current = undefined;
			return;
		}
		if ( shown.current === track ) return;
		shown.current = track;
		attempt.view( step, variant );
	}, [ attempt, step, variant, visible, track ] );
	return track;
}
