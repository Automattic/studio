import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { updateResponsivePreview, useResponsivePreview } from '@/data/responsive-preview';
import { renderWithProviders } from '@/test/render';
import { ResponsiveToolbar } from './toolbar';
import { ResponsiveViewport } from './viewport';

function Controls( { siteId }: { siteId: string } ) {
	const settings = useResponsivePreview( siteId );
	return (
		<>
			<ResponsiveToolbar siteId={ siteId } settings={ settings } fitScale={ 0.5 } />
			<ResponsiveViewport siteId={ siteId } settings={ settings }>
				<iframe title="Site page" />
			</ResponsiveViewport>
		</>
	);
}

async function setup( name: string ) {
	const siteId = `responsive-tracks-${ name }`;
	updateResponsivePreview( siteId, {
		enabled: true,
		preset: 'responsive',
		width: 400,
		height: 800,
		zoom: 1,
	} );
	const view = renderWithProviders( <Controls siteId={ siteId } /> );
	await screen.findByRole( 'toolbar', { name: 'Responsive preview' } );
	return { ...view, siteId };
}

const width = () => screen.getByRole( 'textbox', { name: 'Width' } );
type User = ReturnType< typeof renderWithProviders >[ 'user' ];

async function selectPreset( user: User, name: RegExp, current = 'Responsive' ) {
	await user.click( screen.getByRole( 'button', { name: current } ) );
	await user.click( await screen.findByRole( 'menuitemradio', { name } ) );
}

function rightHandle() {
	const edge = screen.getByRole( 'button', { name: 'Resize viewport: Right' } );
	Object.assign( edge, { setPointerCapture: () => {}, releasePointerCapture: () => {} } );
	return edge;
}

function pointer( edge: HTMLElement, type: string, clientX = 100 ) {
	// jsdom's PointerEvent shim is MouseEvent and otherwise drops pointerId.
	fireEvent(
		edge,
		Object.assign( new MouseEvent( type, { bubbles: true, clientX } ), { pointerId: 1 } )
	);
}

describe( 'responsive preview telemetry', () => {
	it( 'keeps preset selection and resize completion working when telemetry rejects or throws', async () => {
		const { user, connector } = await setup( 'failures' );
		connector.trackEvent.mockRejectedValueOnce( new Error( 'Offline' ) );
		await selectPreset( user, /^iPhone 16e/ );
		expect( width() ).toHaveValue( '390' );
		connector.trackEvent.mockImplementationOnce( () => {
			throw new Error( 'Unavailable' );
		} );
		const edge = rightHandle();
		pointer( edge, 'pointerdown' );
		pointer( edge, 'pointermove', 110 );
		expect( () => pointer( edge, 'pointerup', 110 ) ).not.toThrow();
		expect( width() ).toHaveValue( '410' );
	} );
} );
