import { resetAppMessagesForTests } from '@/data/app-messages';
import { AppToasts } from '@/features/notifications';
import { blueprintLibraryResponse } from '@/test/blueprint-library';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiSettings, createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderApp, renderWithProviders } from '@/test/render';
import { Tour } from './tour';
import type { TourProgress } from '@/data/core';

const availableQuota = {
	costResetDate: undefined,
	studioCodeAiHasAccess: undefined,
	studioCodeAiAccess: undefined,
	purchasedAtTopUp: undefined,
	allowanceRemaining: undefined,
	purchasedRemaining: undefined,
	costUsage: 0,
	costCap: 100,
	emailVerified: true,
	hasPaymentMethod: true,
};

afterEach( () => {
	resetAppMessagesForTests();
	vi.unstubAllGlobals();
	vi.useRealTimers();
	localStorage.removeItem( 'studio-ui-sidebar-collapsed' );
} );

function setup(
	initial: TourProgress,
	{ annotate = true, sites = [ makeSite() ], signedIn = true } = {}
) {
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( url ) =>
			blueprintLibraryResponse( url, [
				{
					slug: 'substrata',
					title: 'Substrata',
					excerpt: 'A starting design',
					image: 'https://example.test/substrata.jpg',
					playground_url: 'https://playground.test/substrata',
					blueprint: { steps: [] },
				},
			] )
		)
	);
	const connector = createFakeConnector( {
		sites,
		user: signedIn ? TEST_USER : null,
		tourProgress: initial,
	} );
	connector.capabilities.annotatePreview = annotate;
	return { connector, readProgress: () => connector.state.tourProgress };
}

function Targets( { onAction }: { onAction?: () => void } ) {
	return (
		<>
			<button data-tour="intro">Add site</button>
			<textarea aria-label="Message" data-tour="composer" />
			<button data-tour="annotate">Annotate</button>
			<button data-tour="publish" onClick={ onAction }>
				Publish
			</button>
			<Tour />
		</>
	);
}

function InteractiveTargets( { toolsReady = true, allowAnnotation = true } = {} ) {
	const [ active, setActive ] = useState( false );
	const [ drawing, setDrawing ] = useState( false );
	const [ staged, setStaged ] = useState( false );
	return (
		<>
			<input aria-label="Other UI" />
			<textarea
				aria-label="Message"
				data-tour="composer"
				data-tour-annotations={ staged || undefined }
			/>
			<span data-tour="annotate">
				<button aria-pressed={ active } onClick={ () => allowAnnotation && setActive( ! active ) }>
					Annotate
				</button>
			</span>
			<div
				hidden={ ! active || ! toolsReady }
				data-tour="annotate-tools"
				role="group"
				aria-label="Annotation tools"
			>
				<button aria-pressed={ ! drawing } onClick={ () => setDrawing( false ) }>
					Select
				</button>
				<button aria-pressed={ drawing } onClick={ () => setDrawing( true ) }>
					Draw
				</button>
			</div>
			{ active ? (
				<button onClick={ () => setStaged( true ) }>Add annotation to draft</button>
			) : null }
			<button data-tour="publish">Publish</button>
			<Tour />
		</>
	);
}

describe( 'interactive tour', () => {
	it( 'tracks a fresh installation from the gallery to completion', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [], annotate: false } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		const advance = async ( name: string, button = 'Next' ) => {
			const tip = await screen.findByRole( 'dialog', { name } );
			await user.click( within( tip ).getByRole( 'button', { name: button } ) );
		};
		await advance( 'Start from scratch' );
		await screen.findByRole( 'dialog', { name: 'Start with a blueprint' } );
		await user.click( screen.getByRole( 'button', { name: 'View Substrata' } ) );
		await advance( 'Make it yours', 'Start with this site' );
		await advance( 'Work with your WordPress' );
		await advance( 'Publish your WordPress' );
		await advance( 'Keep creating', 'Done, thanks!' );
		await waitFor( () => expect( readProgress().step ).toBe( 'completed' ) );
		window.dispatchEvent( new Event( 'pagehide' ) );

		const events = connector.trackEvent.mock.calls.filter(
			( [ event ] ) =>
				event === TRACKS_EVENTS.TOUR_STEP_VIEWED || event === TRACKS_EVENTS.TOUR_ACTION
		);
		const steps = [
			[ 'create', 2 ],
			[ 'create-design', 3 ],
			[ 'create-blueprint', 4 ],
			[ 'composer', 5 ],
			[ 'publish', 10 ],
			[ 'more-sites', 11 ],
		];
		const views = events.filter( ( [ event ] ) => event === TRACKS_EVENTS.TOUR_STEP_VIEWED );
		expect( views.map( ( [ , props ] ) => [ props?.step, props?.step_index ] ) ).toEqual( steps );
		let currentStep = views[ 0 ][ 1 ];
		for ( const [ event, props ] of events ) {
			if ( event === TRACKS_EVENTS.TOUR_STEP_VIEWED ) currentStep = props;
			expect( props ).toMatchObject( {
				step: currentStep?.step,
				step_index: currentStep?.step_index,
				step_count: 11,
				tour_version: '1',
				attempt_id: views[ 0 ][ 1 ]?.attempt_id,
			} );
			expect( props?.outcome ).not.toBe( 'abandoned' );
		}
		expect( events.at( -1 )?.[ 1 ]?.outcome ).toBe( 'completed' );
	} );

	it.each( [ 'pagehide', 'unmount' ] )(
		'records the last visible step once on %s',
		async ( exit ) => {
			const { connector } = setup( { step: 'composer' } );
			const { user, unmount } = renderWithProviders( <Targets />, { connector } );
			await user.click( await screen.findByRole( 'button', { name: 'Next' } ) );
			await screen.findByRole( 'dialog', { name: 'Annotate changes' } );
			if ( exit === 'pagehide' ) window.dispatchEvent( new Event( 'pagehide' ) );
			else unmount();
			expect( connector.trackEvent ).toHaveBeenCalledWith(
				TRACKS_EVENTS.TOUR_ACTION,
				expect.objectContaining( {
					step: 'annotate',
					step_index: 7,
					step_count: 11,
					tour_version: '1',
					outcome: 'abandoned',
					action: 'abandon',
					elapsed_ms: expect.any( Number ),
				} )
			);
			unmount();
			expect(
				connector.trackEvent.mock.calls.filter( ( [ , props ] ) => props?.outcome === 'abandoned' )
			).toHaveLength( 1 );
		}
	);

	it( 'records leaving the creation tour without a site', async () => {
		const { connector } = setup( { step: 'create' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await user.click( screen.getByRole( 'button', { name: 'Close Add a WordPress' } ) );
		await waitFor( () =>
			expect( connector.trackEvent ).toHaveBeenCalledWith(
				TRACKS_EVENTS.TOUR_ACTION,
				expect.objectContaining( { step: 'create', outcome: 'abandoned' } )
			)
		);
	} );

	it( 'records dismissing the pause notice as leaving the tour', async () => {
		const { connector } = setup( { step: 'publish' } );
		const { user } = renderWithProviders(
			<>
				<Targets />
				<AppToasts />
			</>,
			{ connector }
		);
		const tip = await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } );
		within( tip ).getByRole( 'button', { name: 'Next' } ).focus();
		await user.keyboard( '{Escape}' );
		const dismiss = await screen.findByRole( 'button', { name: 'Dismiss “Tour paused”' } );
		expect( connector.trackEvent ).not.toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( { outcome: 'abandoned' } )
		);
		await user.click( dismiss );
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( { step: 'publish', outcome: 'abandoned' } )
		);
	} );

	it( 'introduces all workspace steps without running actions and persists completion', async () => {
		const { connector, readProgress } = setup( {
			step: 'composer',
		} );
		const onAction = vi.fn();
		const { user } = renderWithProviders( <Targets onAction={ onAction } />, { connector } );
		expect(
			await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
		).toBeVisible();
		expect( screen.queryByRole( 'status' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Skip tour' } ) ).not.toBeInTheDocument();
		await user.click( screen.getByRole( 'button', { name: 'Next' } ) );
		const annotate = await screen.findByRole( 'dialog', {
			name: 'Annotate changes',
		} );
		await user.click( within( annotate ).getByRole( 'button', { name: 'Next' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } ) ).toBeVisible();
		expect( screen.queryByRole( 'status' ) ).not.toBeInTheDocument();
		await user.click( screen.getByRole( 'button', { name: 'Next' } ) );
		await screen.findByRole( 'dialog', { name: 'Keep creating' } );
		await user.click( screen.getByRole( 'button', { name: 'Done, thanks!' } ) );
		await waitFor( () => expect( readProgress().step ).toBe( 'completed' ) );
		expect( screen.getByRole( 'button', { name: 'Add site' } ) ).toHaveFocus();
		expect( onAction ).not.toHaveBeenCalled();
		const views = connector.trackEvent.mock.calls.filter(
			( [ event ] ) => event === TRACKS_EVENTS.TOUR_STEP_VIEWED
		);
		expect( views.map( ( [ , props ] ) => props?.step ) ).toEqual( [
			'composer',
			'annotate',
			'publish',
			'more-sites',
		] );
		expect( new Set( views.map( ( [ , props ] ) => props?.attempt_id ) ).size ).toBe( 1 );
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( { step: 'more-sites', action: 'finish', outcome: 'completed' } )
		);
	} );

	it( 'finishes the tour after publishing without opening Add site', async () => {
		const { connector, readProgress } = setup( { step: 'publish' } );
		const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
		const publish = await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } );
		await user.click( within( publish ).getByRole( 'button', { name: 'Next' } ) );
		const tip = await screen.findByRole( 'dialog', { name: 'Keep creating' } );
		expect( within( tip ).getAllByRole( 'button' ) ).toHaveLength( 1 );
		await user.click( within( tip ).getByRole( 'button', { name: 'Done, thanks!' } ) );
		await waitFor( () => expect( readProgress().step ).toBe( 'completed' ) );
		expect( connector.continueSession ).not.toHaveBeenCalled();
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
	} );

	it.each( [ 'try-chat', 'share' ] as const )(
		'resumes the retired %s step at Publish',
		async ( step ) => {
			const { connector, readProgress } = setup( { step }, { signedIn: false } );
			renderApp( { connector, path: '/sites/site-1/new' } );
			expect(
				await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } )
			).toBeVisible();
			expect( readProgress().step ).toBe( 'publish' );
			expect( connector.continueSession ).not.toHaveBeenCalled();
		}
	);

	it( 'explains the dock after Make a change and closes annotation mode with Continue tour', async () => {
		const { connector, readProgress } = setup( { step: 'annotate' } );
		const { user } = renderWithProviders( <InteractiveTargets />, { connector } );
		const tip = await screen.findByRole( 'dialog', { name: 'Annotate changes' } );
		await user.click( within( tip ).getByRole( 'button', { name: 'Make a change' } ) );
		const tools = await screen.findByRole( 'dialog', { name: 'Point, select, or draw' } );
		expect( readProgress().step ).toBe( 'annotate-tools' );
		expect( screen.getByRole( 'button', { name: 'Annotate' } ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await user.click( screen.getByRole( 'button', { name: 'Draw' } ) );
		expect( screen.getByRole( 'button', { name: 'Draw' } ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		expect( tools ).toBeVisible();
		await user.click( within( tools ).getByRole( 'button', { name: 'Continue tour' } ) );
		expect( screen.getByRole( 'button', { name: 'Annotate' } ) ).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		expect( await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } ) ).toBeVisible();
	} );

	it( 'waits for annotation authorization and the inspector before showing the tools', async () => {
		const { connector, readProgress } = setup( { step: 'annotate' } );
		function DelayedInspector() {
			const [ allowed, setAllowed ] = useState( false );
			const [ ready, setReady ] = useState( false );
			return (
				<>
					<button onClick={ () => setAllowed( true ) }>Finish sign-in</button>
					<button onClick={ () => setReady( true ) }>Finish loading</button>
					<InteractiveTargets allowAnnotation={ allowed } toolsReady={ ready } />
				</>
			);
		}
		const { user } = renderWithProviders( <DelayedInspector />, { connector } );
		const tip = await screen.findByRole( 'dialog', { name: 'Annotate changes' } );
		await user.click( within( tip ).getByRole( 'button', { name: 'Make a change' } ) );
		expect( readProgress().step ).toBe( 'annotate' );
		await user.click( screen.getByRole( 'button', { name: 'Finish sign-in' } ) );
		await user.click( within( tip ).getByRole( 'button', { name: 'Make a change' } ) );
		await waitFor( () => expect( readProgress().step ).toBe( 'annotate-tools' ) );
		expect(
			screen.queryByRole( 'dialog', { name: 'Publish your WordPress' } )
		).not.toBeInTheDocument();
		await user.click( screen.getByRole( 'button', { name: 'Finish loading' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Point, select, or draw' } ) ).toBeVisible();
	} );

	it( 'leaves annotation mode open with Try it and explains a note added to the draft', async () => {
		const { connector } = setup( { step: 'annotate' } );
		const { user } = renderWithProviders( <InteractiveTargets />, { connector } );
		const tip = await screen.findByRole( 'dialog', { name: 'Annotate changes' } );
		await user.click( within( tip ).getByRole( 'button', { name: 'Make a change' } ) );
		const tools = await screen.findByRole( 'dialog', { name: 'Point, select, or draw' } );
		await user.click( within( tools ).getByRole( 'button', { name: 'Try it' } ) );
		expect( screen.getByRole( 'button', { name: 'Annotate' } ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		await user.click( screen.getByRole( 'button', { name: 'Add annotation to draft' } ) );
		const context = await screen.findByRole( 'dialog', { name: 'Send your note' } );
		expect( context ).toHaveTextContent(
			'Add anything else you’d like to change, then send your message.'
		);
		expect( connector.continueSession ).not.toHaveBeenCalled();
		await user.click( within( context ).getByRole( 'button', { name: 'Next' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } ) ).toBeVisible();
	} );

	it( 'continues after dismissing the dock tip and closing annotation mode', async () => {
		const { connector } = setup( { step: 'annotate' } );
		const { user } = renderWithProviders( <InteractiveTargets />, { connector } );
		const tip = await screen.findByRole( 'dialog', { name: 'Annotate changes' } );
		await user.click( within( tip ).getByRole( 'button', { name: 'Make a change' } ) );
		const tools = await screen.findByRole( 'dialog', { name: 'Point, select, or draw' } );
		await user.click( within( tools ).getByRole( 'button', { name: 'Try it' } ) );
		await user.click( screen.getByRole( 'button', { name: 'Annotate' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } ) ).toBeVisible();
	} );

	it( 'resumes a saved annotation tip without opening the preview', async () => {
		const { connector, readProgress } = setup( { step: 'annotate' } );
		renderWithProviders( <Targets />, { connector } );
		expect( await screen.findByRole( 'dialog', { name: 'Annotate changes' } ) ).toBeVisible();
		expect( readProgress().step ).toBe( 'annotate' );
		expect( connector.startSite ).not.toHaveBeenCalled();
	} );

	it( 'pauses with Escape and continues from the same step', async () => {
		const { connector, readProgress } = setup( { step: 'composer' } );
		const { user } = renderWithProviders(
			<>
				<Targets />
				<AppToasts />
			</>,
			{ connector }
		);
		const tip = await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } );
		within( tip ).getByRole( 'button', { name: 'Next' } ).focus();
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( readProgress().pause ).toBeTruthy() );
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( { step: 'composer', action: 'escape', outcome: 'paused' } )
		);
		expect(
			screen.queryByRole( 'dialog', { name: 'Work with your WordPress' } )
		).not.toBeInTheDocument();
		expect( screen.getByText( 'Tour paused' ) ).toBeVisible();
		await user.click( screen.getByRole( 'button', { name: 'Continue' } ) );
		expect(
			await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
		).toBeVisible();
		expect( readProgress().step ).toBe( 'composer' );
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( { step: 'composer', action: 'resume', outcome: 'resumed' } )
		);
		expect(
			connector.trackEvent.mock.calls.filter(
				( [ event ] ) => event === TRACKS_EVENTS.TOUR_STEP_VIEWED
			)
		).toHaveLength( 2 );
		expect( connector.trackEvent ).not.toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( { outcome: 'abandoned' } )
		);
	} );

	it( 'restores the highlighted Blueprint after pausing from the card and relaunching', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
		const firstView = renderApp( { connector, path: '/sites?addSite=create' } );
		const first = await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await firstView.user.click( within( first ).getByRole( 'button', { name: 'Next' } ) );
		await screen.findByRole( 'dialog', { name: 'Start with a blueprint' } );
		expect( screen.getByRole( 'button', { name: 'View Substrata' } ) ).toHaveFocus();
		await firstView.user.keyboard( '{Escape}' );
		await screen.findByText( 'Tour paused' );
		expect( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).toBeVisible();
		expect( readProgress().step ).toBe( 'create' );
		firstView.unmount();
		resetAppMessagesForTests();
		const { user } = renderApp( { connector, path: '/sites' } );
		await user.click( await screen.findByRole( 'button', { name: 'Continue' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Start with a blueprint' } ) ).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'reopens the same Blueprint details when continuing from another frontend', async () => {
		const { connector } = setup( { step: 'create' }, { sites: [] } );
		const first = renderApp( { connector, path: '/sites?addSite=create' } );
		await first.user.click( await screen.findByRole( 'button', { name: 'View Substrata' } ) );
		const details = await screen.findByRole( 'dialog', { name: 'Make it yours' } );
		within( details ).getByRole( 'button', { name: 'Got it' } ).focus();
		await first.user.keyboard( '{Escape}' );
		await screen.findByText( 'Tour paused' );
		first.unmount();
		resetAppMessagesForTests();
		const { user } = renderApp( { connector, path: '/sites' } );
		await user.click( await screen.findByRole( 'button', { name: 'Continue' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Make it yours' } ) ).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'offers Skip tour on the opening step and preserves dismissal after relaunch', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
		const { user, unmount } = renderApp( { connector, path: '/sites?addSite=create' } );
		const introduction = await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await user.click( within( introduction ).getByRole( 'button', { name: 'Skip tour' } ) );
		await waitFor( () => expect( readProgress().step ).toBe( 'skipped' ) );
		window.dispatchEvent( new Event( 'pagehide' ) );
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( { step: 'create', outcome: 'skipped' } )
		);
		expect( connector.trackEvent ).not.toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( { outcome: 'abandoned' } )
		);
		unmount();
		connector.getTourProgress.mockClear();
		renderApp( { connector, path: '/sites?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		await waitFor( () => expect( connector.getTourProgress ).toHaveBeenCalled() );
		expect(
			screen.queryByRole( 'dialog', { name: 'Start from scratch' } )
		).not.toBeInTheDocument();
	} );

	it.each( [ undefined, 'ineligible', 'completed', 'skipped' ] as const )(
		'does not autostart for %s profiles',
		async ( step ) => {
			const { connector } = setup( { step } );
			renderWithProviders( <Targets />, { connector } );
			await waitFor( () => expect( connector.getTourProgress ).toHaveBeenCalled() );
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		}
	);

	it( 'introduces creation choices without selecting or creating a site', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		const introduction = await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		expect( within( introduction ).getByRole( 'button', { name: 'Skip tour' } ) ).toBeVisible();
		expect( within( introduction ).queryByRole( 'status' ) ).not.toBeInTheDocument();
		within( introduction ).getByRole( 'button', { name: 'Next' } ).focus();
		await user.keyboard( '{Enter}' );
		const designTip = await screen.findByRole( 'dialog', { name: 'Start with a blueprint' } );
		expect(
			within( designTip ).queryByRole( 'button', { name: 'Skip tour' } )
		).not.toBeInTheDocument();
		expect( within( designTip ).queryByRole( 'status' ) ).not.toBeInTheDocument();
		await user.click( within( designTip ).getByRole( 'button', { name: 'Browse designs' } ) );
		await waitFor( () => expect( designTip ).not.toBeInTheDocument() );
		expect( screen.getByRole( 'button', { name: 'View Substrata' } ) ).toHaveFocus();
		expect( screen.getByRole( 'button', { name: 'Start with Blank site' } ) ).toBeVisible();
		expect( screen.queryByLabelText( 'Site name' ) ).not.toBeInTheDocument();
		expect( readProgress().step ).toBe( 'create' );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'keeps the creation tips next to their highlighted cards in keyboard order', async () => {
		const { connector } = setup( { step: 'create' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		const introduction = await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		const blank = screen.getByRole( 'button', { name: 'Start with Blank site' } );
		const skip = within( introduction ).getByRole( 'button', { name: 'Skip tour' } );
		const next = within( introduction ).getByRole( 'button', { name: 'Next' } );
		expect( blank ).toHaveFocus();
		await waitFor( () =>
			expect( blank ).toHaveAccessibleDescription(
				'A blank WordPress site, ready to become whatever you have in mind. Already have a site? Connect it or import a backup.'
			)
		);
		await user.tab();
		expect( skip ).toHaveFocus();
		await user.tab();
		expect( next ).toHaveFocus();
		await user.tab();
		expect( screen.getByRole( 'button', { name: 'View Substrata' } ) ).toHaveFocus();
		await user.tab( { shift: true } );
		expect( next ).toHaveFocus();
		await user.tab( { shift: true } );
		expect( skip ).toHaveFocus();
		await user.tab( { shift: true } );
		expect( blank ).toHaveFocus();
		await user.tab();
		await user.tab();
		await user.keyboard( '{Enter}' );
		const designTip = await screen.findByRole( 'dialog', { name: 'Start with a blueprint' } );
		const design = screen.getByRole( 'button', { name: 'View Substrata' } );
		expect( design ).toHaveFocus();
		await user.tab();
		expect( within( designTip ).getByRole( 'button', { name: 'Browse designs' } ) ).toHaveFocus();
	} );

	it( 'preserves a control’s existing description when a tour tip closes', async () => {
		const { connector } = setup( { step: 'composer' } );
		const { user } = renderWithProviders(
			<>
				<span id="existing-description">Existing hint</span>
				<textarea
					aria-label="Message"
					aria-describedby="existing-description"
					data-tour="composer"
				/>
				<Tour />
			</>,
			{ connector }
		);
		await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } );
		const message = screen.getByRole( 'textbox', { name: 'Message' } );
		await waitFor( () =>
			expect( message ).toHaveAccessibleDescription( /Existing hint Tell WordPress Studio/ )
		);
		message.focus();
		await user.tab();
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( message ).toHaveAccessibleDescription( 'Existing hint' ) );
	} );

	it( 'keeps a direct description available while a tour tip is open', async () => {
		const { connector } = setup( { step: 'publish' } );
		renderWithProviders(
			<>
				<button data-tour="publish" aria-description="Publishing is unavailable">
					Publish
				</button>
				<Tour />
			</>,
			{ connector }
		);
		await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } );
		expect( screen.getByRole( 'button', { name: 'Publish' } ) ).toHaveAccessibleDescription(
			'Publishing is unavailable'
		);
	} );

	it.each( [ 'Existing site', 'Import' ] )(
		'keeps %s available without touring the tab',
		async ( tab ) => {
			const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
			const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
			await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
			if ( tab === 'Import' ) {
				await user.click( screen.getByRole( 'button', { name: 'Next' } ) );
				await screen.findByRole( 'dialog', { name: 'Start with a blueprint' } );
			}
			await user.click( screen.getByRole( 'tab', { name: tab } ) );
			expect(
				screen.queryByRole( 'dialog', { name: 'Start from scratch' } )
			).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'dialog', { name: 'Start with a blueprint' } )
			).not.toBeInTheDocument();
			expect( readProgress().step ).toBe( 'create' );
			expect( connector.createSite ).not.toHaveBeenCalled();
			await user.click( screen.getByRole( 'tab', { name: 'New' } ) );
			expect(
				await screen.findByRole( 'dialog', {
					name: tab === 'Existing site' ? 'Start from scratch' : 'Start with a blueprint',
				} )
			).toBeVisible();
		}
	);

	it( 'continues to Blank site when blueprints are unavailable', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
		vi.mocked( fetch ).mockResolvedValue( Response.json( { blueprints: [] } ) );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		const tip = await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await user.click( within( tip ).getByRole( 'button', { name: 'Got it' } ) );
		await waitFor( () => expect( tip ).not.toBeInTheDocument() );
		expect( screen.getByRole( 'button', { name: 'Start with Blank site' } ) ).toHaveFocus();
		expect( readProgress().step ).toBe( 'create' );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'returns to creation guidance when leaving Blueprint details', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await user.click( screen.getByRole( 'button', { name: 'View Substrata' } ) );
		await screen.findByRole( 'dialog', { name: 'Make it yours' } );
		await user.click( screen.getByRole( 'button', { name: 'Back to Blueprints' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Start from scratch' } ) ).toBeVisible();
		const views = connector.trackEvent.mock.calls.filter(
			( [ event ] ) => event === TRACKS_EVENTS.TOUR_STEP_VIEWED
		);
		expect( views.map( ( [ , props ] ) => [ props?.step, props?.step_index ] ) ).toEqual( [
			[ 'create', 2 ],
			[ 'create-blueprint', 4 ],
			[ 'create', 2 ],
		] );
		expect( readProgress().step ).toBe( 'create' );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it.each( [ 'blank', 'blueprint' ] )(
		'continues from %s site creation to the composer',
		async ( source ) => {
			const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
			const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
			await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
			if ( source === 'blueprint' ) {
				await user.click( await screen.findByRole( 'button', { name: 'View Substrata' } ) );
				const blueprintTip = await screen.findByRole( 'dialog', {
					name: 'Make it yours',
				} );
				await user.click(
					within( blueprintTip ).getByRole( 'button', { name: 'Start with this site' } )
				);
				expect(
					await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
				).toBeVisible();
				expect( readProgress().step ).toBe( 'composer' );
				expect( connector.createSite ).toHaveBeenCalledTimes( 1 );
				return;
			}
			await user.click( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) );
			await screen.findByLabelText( 'Site name' );
			expect( screen.queryByRole( 'dialog', { name: 'Make it yours' } ) ).not.toBeInTheDocument();
			expect( readProgress().step ).toBe( 'create' );
			const create = screen.getByRole( 'button', { name: 'Create site' } );
			await waitFor( () => expect( create ).toBeEnabled() );
			await user.click( create );
			expect(
				await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
			).toBeVisible();
			expect( readProgress().step ).toBe( 'composer' );
			expect( connector.createSite ).toHaveBeenCalledTimes( 1 );
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
		}
	);

	it( 'resumes the tour after a successful creation retry', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
		connector.createSite.mockRejectedValueOnce( new Error( 'Could not create the site.' ) );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		await user.click( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) );
		const create = screen.getByRole( 'button', { name: 'Create site' } );
		await waitFor( () => expect( create ).toBeEnabled() );
		await user.click( create );
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalledTimes( 1 ) );
		await waitFor( () => expect( create ).toBeEnabled() );
		expect( readProgress().step ).toBe( 'create' );
		await user.click( create );
		expect(
			await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
		).toBeVisible();
		expect( connector.createSite ).toHaveBeenCalledTimes( 2 );
		expect( readProgress().step ).toBe( 'composer' );
	} );

	it( 'Escape pauses the introduction without closing site creation', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		screen.getByRole( 'button', { name: 'Skip tour' } ).focus();
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( readProgress().pause ).toBeTruthy() );
		expect( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).toBeVisible();
	} );

	it( 'allows typing and other UI while a tour tip is open', async () => {
		const { connector } = setup( { step: 'composer' } );
		const { user } = renderWithProviders( <InteractiveTargets />, { connector } );
		await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } );
		await user.type( screen.getByRole( 'textbox', { name: 'Message' } ), 'Make a portfolio' );
		expect( screen.getByRole( 'textbox', { name: 'Message' } ) ).toHaveValue( 'Make a portfolio' );
		await user.type( screen.getByRole( 'textbox', { name: 'Other UI' } ), 'still works' );
		expect( screen.getByRole( 'textbox', { name: 'Other UI' } ) ).toHaveValue( 'still works' );
	} );

	it( 'moves keyboard focus to the next highlighted control when advancing', async () => {
		const { connector } = setup( { step: 'composer' } );
		const { user } = renderWithProviders( <Targets />, { connector } );
		await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } );
		screen.getByRole( 'textbox', { name: 'Message' } ).focus();
		await user.tab();
		expect( screen.getByRole( 'button', { name: 'Next' } ) ).toHaveFocus();
		await user.keyboard( '{Enter}' );
		await screen.findByRole( 'dialog', { name: 'Annotate changes' } );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Annotate' } ) ).toHaveFocus()
		);
		await user.tab();
		expect( screen.getByRole( 'button', { name: 'Next' } ) ).toHaveFocus();
		await user.keyboard( '{Enter}' );
		await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Publish' } ) ).toHaveFocus()
		);
	} );

	it( 'pauses publishing guidance during annotation mode and resumes after exiting', async () => {
		const { connector, readProgress } = setup( { step: 'composer' } );
		const { user } = renderWithProviders( <InteractiveTargets />, { connector } );
		await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } );
		await user.click( screen.getByRole( 'button', { name: 'Next' } ) );
		await screen.findByRole( 'dialog', { name: 'Annotate changes' } );
		await user.click(
			within( screen.getByRole( 'dialog', { name: 'Annotate changes' } ) ).getByRole( 'button', {
				name: 'Next',
			} )
		);
		await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } );
		await user.click( screen.getByRole( 'button', { name: 'Annotate' } ) );
		await waitFor( () => expect( readProgress().step ).toBe( 'publish' ) );
		expect( screen.getByRole( 'button', { name: 'Annotate' } ) ).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		expect(
			screen.queryByRole( 'dialog', { name: 'Publish your WordPress' } )
		).not.toBeInTheDocument();
		await user.click( screen.getByRole( 'button', { name: 'Annotate' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } ) ).toBeVisible();
	} );

	it( 'guides a signed-out user to connect and preserves the step when settings close', async () => {
		const { connector, readProgress } = setup( { step: 'composer' }, { signedIn: false } );
		const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
		const connectionTip = await screen.findByRole( 'dialog', { name: 'Get ready to chat' } );
		await waitFor( () =>
			expect( connector.trackEvent ).toHaveBeenCalledWith(
				TRACKS_EVENTS.TOUR_STEP_VIEWED,
				expect.objectContaining( { step: 'composer', variant: 'connect' } )
			)
		);
		expect( within( connectionTip ).queryByRole( 'status' ) ).not.toBeInTheDocument();
		expect( connectionTip ).toHaveTextContent(
			'Sign in with your AI subscription or start with WordPress.com. Chat to make changes.'
		);
		await user.click(
			within( screen.getByRole( 'dialog', { name: 'Get ready to chat' } ) ).getByRole( 'button', {
				name: 'Connect',
			} )
		);
		await screen.findByRole( 'dialog', { name: 'Settings' } );
		const providerTip = await screen.findByRole( 'dialog', {
			name: 'Connect with WordPress.com',
		} );
		expect( providerTip ).toHaveTextContent(
			'Sign in or create a free account to start making changes to your site through chat.'
		);
		await user.click( within( providerTip ).getByRole( 'button', { name: 'Got it' } ) );
		expect(
			within( screen.getByRole( 'tabpanel', { name: 'Models' } ) ).getByRole( 'button', {
				name: 'Log in or create account',
			} )
		).toHaveFocus();
		expect( screen.queryByRole( 'dialog', { name: 'Get ready to chat' } ) ).not.toBeInTheDocument();
		expect( readProgress().step ).toBe( 'composer' );
		await user.click( screen.getByRole( 'button', { name: 'Close settings' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Get ready to chat' } ) ).toBeVisible();
		await user.click( screen.getByRole( 'button', { name: 'Skip' } ) );
		const publish = await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } );
		expect( publish ).toHaveTextContent(
			'Share a preview to get feedback, or publish your site so anyone can discover it.'
		);
	} );

	it( 'keeps keyboard focus in the tour when continuing without connecting', async () => {
		const { connector } = setup( { step: 'composer' }, { signedIn: false, annotate: false } );
		const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
		const tip = await screen.findByRole( 'dialog', { name: 'Get ready to chat' } );
		within( screen.getByRole( 'alert' ) ).getByRole( 'button', { name: 'Connect' } ).focus();
		await user.tab();
		expect( within( tip ).getByRole( 'button', { name: 'Skip' } ) ).toHaveFocus();
		await user.keyboard( '{Enter}' );
		await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } );
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toHaveFocus()
		);
	} );

	it( 'resumes the tour after connecting WordPress.com from the tour', async () => {
		const { connector, readProgress } = setup( { step: 'composer' }, { signedIn: false } );
		let finishSelecting: () => void = () => {};
		connector.setAiProvider.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finishSelecting = () => resolve( aiSettings( 'wpcom', [ 'wpcom' ] ) );
				} )
		);
		const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
		await screen.findByRole( 'dialog', { name: 'Get ready to chat' } );
		await user.click(
			within( screen.getByRole( 'dialog', { name: 'Get ready to chat' } ) ).getByRole( 'button', {
				name: 'Connect',
			} )
		);
		const providerTip = await screen.findByRole( 'dialog', { name: 'Connect with WordPress.com' } );
		await user.click( within( providerTip ).getByRole( 'button', { name: 'Got it' } ) );
		await user.click(
			within( screen.getByRole( 'tabpanel', { name: 'Models' } ) ).getByRole( 'button', {
				name: 'Log in or create account',
			} )
		);

		await waitFor( () => expect( connector.setAiProvider ).toHaveBeenCalledWith( 'wpcom' ) );
		expect( screen.getByRole( 'dialog', { name: 'Settings' } ) ).toBeVisible();
		await act( async () => finishSelecting() );
		await waitFor( () => {
			expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument();
		} );
		expect( readProgress().step ).toBe( 'composer' );
		expect(
			await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
		).toBeVisible();
		expect( connector.trackEvent ).toHaveBeenCalledWith(
			TRACKS_EVENTS.TOUR_ACTION,
			expect.objectContaining( {
				step: 'wpcom-connect',
				action: 'authenticated',
				outcome: 'resumed',
			} )
		);
	} );

	it( 'guides the first prompt at low credit and points to Add credits when the balance runs out', async () => {
		const { connector } = setup( { step: 'composer' } );
		const low = { ...availableQuota, allowanceRemaining: 8, purchasedRemaining: 0 };
		connector.getStudioAssistantQuota.mockResolvedValue( low );
		const { queryClient, user } = renderApp( { connector, path: '/sites/site-1/new' } );
		expect( await screen.findByText( '8% free left.' ) ).toBeVisible();
		expect(
			await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
		).toBeVisible();

		connector.getStudioAssistantQuota.mockResolvedValue( { ...low, allowanceRemaining: 0 } );
		await act( () => queryClient.invalidateQueries( { queryKey: [ 'assistant-quota' ] } ) );
		const tip = await screen.findByRole( 'dialog', { name: 'Out of credits' } );
		expect( tip ).toHaveTextContent( 'Add AI credits to keep the conversation going.' );
		expect( within( tip ).queryByRole( 'status' ) ).not.toBeInTheDocument();
		await user.click( within( tip ).getByRole( 'button', { name: 'Next' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } ) ).toBeVisible();
	} );

	it.each( [
		{
			title: 'Add a payment method',
			quota: { hasPaymentMethod: false },
			message: 'WordPress.com AI needs a payment method on file',
		},
		{
			title: 'Switch providers',
			quota: { studioCodeAiHasAccess: false },
			message: 'Your current provider isn’t available here.',
		},
		{
			title: 'Switch providers',
			quota: { studioCodeAiHasAccess: false, studioCodeAiAccess: 'blocked' as const },
			message: 'Your current provider isn’t available here.',
		},
	] )(
		'points to the existing access action for $title ($message)',
		async ( { title, quota, message } ) => {
			const { connector } = setup( { step: 'composer' } );
			connector.getStudioAssistantQuota.mockResolvedValue( { ...availableQuota, ...quota } );
			const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
			const tip = await screen.findByRole( 'dialog', { name: title } );
			expect( tip ).toHaveTextContent( message );
			expect( within( tip ).queryByRole( 'status' ) ).not.toBeInTheDocument();
			await user.click( within( tip ).getByRole( 'button', { name: 'Next' } ) );
			expect(
				await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } )
			).toBeVisible();
		}
	);

	it.each( [
		[ 'provider', 'Couldn’t reach your provider', 'check your provider settings' ],
		[ 'quota', 'AI is unavailable right now', 'Give it a moment, then try again.' ],
		[ 'offline', 'You’re offline', 'Reconnect to send your first prompt.' ],
	] )( 'names the %s interruption without tour progress', async ( kind, title, description ) => {
		const { connector } = setup( { step: 'composer' } );
		if ( kind === 'provider' ) {
			connector.getAiSettings.mockRejectedValue( new Error( 'Provider unavailable' ) );
		} else {
			connector.getStudioAssistantQuota.mockRejectedValue(
				new Error( kind === 'offline' ? 'offline' : 'Quota unavailable' )
			);
		}
		renderApp( { connector, path: '/sites/site-1/new' } );
		const tip = await screen.findByRole( 'dialog', { name: title } );
		expect( tip ).toHaveTextContent( description );
		expect( within( tip ).queryByRole( 'status' ) ).not.toBeInTheDocument();
	} );

	it( 'changes to prompting when the provider becomes ready', async () => {
		const { connector } = setup(
			{ step: 'composer' },
			{ signedIn: false, sites: [ makeSite( { running: true } ) ] }
		);
		const { queryClient } = renderApp( { connector, path: '/sites/site-1/new' } );
		await screen.findByRole( 'dialog', { name: 'Get ready to chat' } );
		await act( async () => {
			const settings = aiSettings( 'anthropic', [ 'anthropic' ] );
			connector.getAiSettings.mockResolvedValue( settings );
			await queryClient.invalidateQueries( { queryKey: [ 'ai-settings' ] } );
		} );
		const readyTip = await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } );
		expect( readyTip ).toBeVisible();
	} );

	it( 'continues to publishing when the site is stopped and has no annotation toolbar', async () => {
		const { connector } = setup( { step: 'composer' } );
		const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
		await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } );
		await user.click( screen.getByRole( 'button', { name: 'Next' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Publish your WordPress' } ) ).toBeVisible();
		expect( connector.startSite ).not.toHaveBeenCalled();
	} );

	it.each( [ 1280, 800 ] )(
		'leaves the sidebar under user control during the introduction at %ipx',
		async ( width ) => {
			vi.stubGlobal( 'innerWidth', width );
			localStorage.setItem( 'studio-ui-sidebar-collapsed', 'true' );
			const { connector, readProgress } = setup( { step: 'intro' } );
			const { user } = renderApp( { connector, path: '/sites/site-1' } );
			expect( await screen.findByRole( 'dialog', { name: 'Open the sidebar' } ) ).toBeVisible();
			expect( screen.queryByRole( 'dialog', { name: 'Sidebar' } ) ).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'separator', { name: 'Resize sidebar' } )
			).not.toBeInTheDocument();
			expect( localStorage.getItem( 'studio-ui-sidebar-collapsed' ) ).toBe( 'true' );
			await user.click(
				within( screen.getByRole( 'main' ) ).getByRole( 'button', { name: 'Show sidebar' } )
			);
			expect( await screen.findByRole( 'dialog', { name: 'Add a new site' } ) ).toBeVisible();
			const hideSidebar = screen
				.getAllByRole( 'button', { name: 'Hide sidebar' } )
				.find( ( button ) => ! button.closest( '[inert]' ) );
			await user.click( hideSidebar! );
			const intro = await screen.findByRole( 'dialog', { name: 'Open the sidebar' } );
			expect( readProgress().step ).toBe( 'intro' );
			expect( screen.queryByRole( 'dialog', { name: 'Sidebar' } ) ).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'separator', { name: 'Resize sidebar' } )
			).not.toBeInTheDocument();
			await user.click( within( intro ).getByRole( 'button', { name: 'Skip tour' } ) );
			await waitFor( () => expect( readProgress().step ).toBe( 'skipped' ) );
			expect( localStorage.getItem( 'studio-ui-sidebar-collapsed' ) ).toBe( 'true' );
			expect( connector.createSite ).not.toHaveBeenCalled();
		}
	);

	it.each( [ 1280, 500 ] )(
		'tours site options before returning to an existing workspace at %ipx',
		async ( width ) => {
			vi.stubGlobal( 'innerWidth', width );
			localStorage.setItem( 'studio-ui-sidebar-collapsed', 'true' );
			const { connector, readProgress } = setup(
				{ step: 'ineligible' },
				{ sites: [ makeSite( { running: width === 500 } ) ] }
			);
			const { history, user } = renderApp( { connector, path: '/sites/site-1' } );
			// A replay does nothing until the sites have loaded.
			await screen.findAllByText( 'My site' );
			act( () => connector.emit( 'onReplayTour' ) );
			const sidebarTip = await screen.findByRole( 'dialog', { name: 'Open the sidebar' } );
			await waitFor( () =>
				expect( connector.trackEvent ).toHaveBeenCalledWith(
					TRACKS_EVENTS.TOUR_STEP_VIEWED,
					expect.objectContaining( {
						step: 'intro',
						step_index: 1,
						step_count: 11,
						tour_version: '1',
						source: 'replay',
						variant: 'sidebar_closed',
					} )
				)
			);
			within( sidebarTip ).getByRole( 'button', { name: 'Show sidebar' } ).focus();
			await user.keyboard( '{Enter}' );
			const intro = await screen.findByRole( 'dialog', { name: 'Add a new site' } );
			const addSite = screen
				.getAllByRole( 'button', { name: 'Add site' } )
				.find( ( button ) => ! button.closest( '[inert]' ) );
			await waitFor( () => expect( addSite ).toHaveFocus() );
			expect( within( intro ).getByRole( 'button', { name: 'Skip tour' } ) ).toBeVisible();
			expect( history.location.pathname ).toBe( '/sites/site-1/new' );
			if ( width === 1280 ) await user.keyboard( '{Enter}' );
			else await user.click( within( intro ).getByRole( 'button', { name: 'Next' } ) );
			const fresh = await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
			expect(
				within( fresh ).queryByRole( 'button', { name: 'Skip tour' } )
			).not.toBeInTheDocument();
			await user.click( within( fresh ).getByRole( 'button', { name: 'Next' } ) );
			const design = await screen.findByRole( 'dialog', { name: 'Start with a blueprint' } );
			expect( within( design ).getByRole( 'button', { name: 'Browse designs' } ) ).toBeVisible();
			await user.click( within( design ).getByRole( 'button', { name: 'Next' } ) );
			expect(
				await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
			).toBeVisible();
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
			expect( readProgress().step ).toBe( 'composer' );
			expect( history.location.pathname ).toBe( '/sites/site-1/new' );
			expect( connector.createSite ).not.toHaveBeenCalled();
			expect( connector.setOnboardingCompleted ).not.toHaveBeenCalled();
			expect( localStorage.getItem( 'studio-ui-sidebar-collapsed' ) ).toBe(
				width <= 800 ? 'true' : 'false'
			);
		}
	);

	it( 'finishes the tour from the sidebar flyout', async () => {
		vi.stubGlobal( 'innerWidth', 800 );
		localStorage.setItem( 'studio-ui-sidebar-collapsed', 'true' );
		const { connector, readProgress } = setup( { step: 'more-sites' } );
		const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
		const open = await screen.findByRole( 'dialog', { name: 'Open the sidebar' } );
		within( open ).getByRole( 'button', { name: 'Show sidebar' } ).focus();
		await user.keyboard( '{Enter}' );
		const final = await screen.findByRole( 'dialog', { name: 'Keep creating' } );
		await waitFor( () => expect( document.activeElement ).toHaveAccessibleName( 'Add site' ) );
		await user.click( within( final ).getByRole( 'button', { name: 'Done, thanks!' } ) );
		await waitFor( () => expect( readProgress().step ).toBe( 'completed' ) );
	} );

	it.each( [ 'close sidebar', 'finish tour' ] )(
		'never returns to the sidebar prompt after the final tip (%s)',
		async ( action ) => {
			const { connector, readProgress } = setup( { step: 'more-sites' } );
			const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
			const final = await screen.findByRole( 'dialog', { name: 'Keep creating' } );
			if ( action === 'finish tour' ) {
				await user.click( within( final ).getByRole( 'button', { name: 'Done, thanks!' } ) );
				await waitFor( () => expect( readProgress().step ).toBe( 'completed' ) );
			}
			await user.click( screen.getByRole( 'button', { name: 'Hide sidebar' } ) );
			await waitFor( () => expect( readProgress().step ).toBe( 'completed' ) );
			await user.click( screen.getByRole( 'button', { name: 'Show sidebar' } ) );
			expect( screen.queryByRole( 'dialog', { name: 'Keep creating' } ) ).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'dialog', { name: 'Open the sidebar' } )
			).not.toBeInTheDocument();
			window.dispatchEvent( new Event( 'pagehide' ) );
			expect( connector.trackEvent ).not.toHaveBeenCalledWith(
				TRACKS_EVENTS.TOUR_ACTION,
				expect.objectContaining( { outcome: 'abandoned' } )
			);
		}
	);

	it( 'dismisses the Blueprint tip without leaving the details', async () => {
		const { connector, readProgress } = setup( { step: 'create' } );
		const { user } = renderApp( { connector, path: '/sites/site-1/new?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await user.click( screen.getByRole( 'button', { name: 'View Substrata' } ) );
		const tip = await screen.findByRole( 'dialog', {
			name: 'Make it yours',
		} );
		await user.click( within( tip ).getByRole( 'button', { name: 'Got it' } ) );
		expect( screen.queryByRole( 'dialog', { name: 'Make it yours' } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Add site' } ) ).toHaveFocus();
		expect( readProgress().step ).toBe( 'create' );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'keeps unsaved site settings when a Help replay is cancelled', async () => {
		const { connector, readProgress } = setup( { step: 'completed' } );
		const { user } = renderApp( { connector, path: '/sites/site-1?settings=site' } );
		const name = await screen.findByRole( 'textbox', { name: 'Site name' } );
		fireEvent.change( name, { target: { value: 'Unsaved site name' } } );
		act( () => connector.emit( 'onReplayTour' ) );
		const discard = await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } );
		await user.click( within( discard ).getByRole( 'button', { name: 'Cancel' } ) );
		expect( name ).toHaveValue( 'Unsaved site name' );
		expect( readProgress().step ).toBe( 'completed' );
	} );

	it.each( [ 'ChatGPT plan', 'API key' ] )(
		'returns to chat after connecting with %s from the tour',
		async ( method ) => {
			const { connector } = setup( { step: 'composer' }, { signedIn: false } );
			connector.connectProvider.mockImplementation( async () => {
				const connected = aiSettings( 'openai', [ 'openai' ] );
				connected.accounts.openai = {
					connected: true,
					method: method === 'API key' ? 'api-key' : 'chatgpt',
				};
				connector.getAiSettings.mockResolvedValue( connected );
				return connected;
			} );
			const { user } = renderApp( { connector, path: '/sites/site-1/new' } );
			const tip = await screen.findByRole( 'dialog', { name: 'Get ready to chat' } );
			await user.click( within( tip ).getByRole( 'button', { name: 'Connect' } ) );
			const providerTip = await screen.findByRole( 'dialog', {
				name: 'Connect with WordPress.com',
			} );
			await user.click( within( providerTip ).getByRole( 'button', { name: 'Got it' } ) );
			const provider = screen.getByRole( 'group', {
				name: method === 'API key' ? 'OpenAI API' : 'ChatGPT',
			} );
			await user.click(
				within( provider ).getByRole( 'button', {
					name: method === 'API key' ? 'Connect' : 'Sign in with ChatGPT',
				} )
			);
			if ( method === 'API key' ) {
				await user.type(
					await screen.findByLabelText( 'OpenAI API key', { selector: 'input' } ),
					'test-provider-key'
				);
				await user.click(
					within( screen.getByRole( 'dialog', { name: 'OpenAI API key' } ) ).getByRole( 'button', {
						name: 'Connect',
					} )
				);
			}
			await waitFor( () => expect( connector.connectProvider ).toHaveBeenCalledOnce() );
			expect(
				await screen.findByRole( 'dialog', { name: 'Work with your WordPress' } )
			).toBeVisible();
			expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument();
		}
	);

	it( 'reopens site creation when replaying without a site', async () => {
		const { connector } = setup( { step: 'skipped' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		await user.click( await screen.findByRole( 'button', { name: 'Close Add a WordPress' } ) );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		act( () => connector.emit( 'onReplayTour' ) );
		expect( await screen.findByRole( 'dialog', { name: 'Start from scratch' } ) ).toBeVisible();
	} );

	it( 'restores outside dismissal immediately after skipping the creation tour', async () => {
		const { connector, readProgress } = setup( { step: 'create' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		const tip = await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await user.click( within( tip ).getByRole( 'button', { name: 'Skip tour' } ) );
		await waitFor( () => expect( tip ).not.toBeInTheDocument() );
		fireEvent.click(
			screen
				.getAllByRole( 'presentation', { hidden: true } )
				.find( ( element ) => element.dataset.variant === 'dimmed' )!
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument()
		);
		expect( readProgress().step ).toBe( 'skipped' );
	} );

	it( 'replays a skipped tour from Help while site creation remains open', async () => {
		const { connector } = setup( { step: 'create' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		const tip = await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await user.click( within( tip ).getByRole( 'button', { name: 'Skip tour' } ) );
		await waitFor( () => expect( tip ).not.toBeInTheDocument() );
		act( () => connector.emit( 'onReplayTour' ) );
		expect( await screen.findByRole( 'dialog', { name: 'Start from scratch' } ) ).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'replays the introduction from command search after continuing to browse', async () => {
		const { connector } = setup( { step: 'create' }, { sites: [] } );
		const { user } = renderApp( { connector, path: '/sites?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Start from scratch' } );
		await user.click( screen.getByRole( 'button', { name: 'Next' } ) );
		const tip = await screen.findByRole( 'dialog', { name: 'Start with a blueprint' } );
		await user.click( within( tip ).getByRole( 'button', { name: 'Browse designs' } ) );
		await waitFor( () => expect( tip ).not.toBeInTheDocument() );
		const isApple = /Mac|iPhone|iPad/.test( navigator.platform );
		fireEvent.keyDown( document, { key: 'k', code: 'KeyK', metaKey: isApple, ctrlKey: ! isApple } );
		await user.type(
			await screen.findByRole( 'combobox', { name: 'Search commands' } ),
			'Take a tour'
		);
		await user.click( screen.getByRole( 'option', { name: 'Take a tour' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Start from scratch' } ) ).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );
} );
