import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { renderWithProviders } from '@/test/render';
import { RenameDialog } from './rename-dialog';

it( 'keeps a failed rename editable and reports a later failure after dismissal', async () => {
	let rejectSave!: ( error: Error ) => void;
	const save = vi.fn(
		() =>
			new Promise< void >( ( _resolve, reject ) => {
				rejectSave = reject;
			} )
	);
	function Example() {
		const [ open, setOpen ] = useState( true );
		return (
			<RenameDialog
				open={ open }
				title="Rename chat"
				inputLabel="Chat title"
				name="Homepage"
				failure="Couldn’t rename the chat"
				fieldError="Couldn’t rename the chat. Try again."
				onSave={ save }
				onClose={ () => setOpen( false ) }
			/>
		);
	}
	const { user } = renderWithProviders( <Example /> );
	const input = await screen.findByRole( 'textbox', { name: 'Chat title' } );
	fireEvent.change( input, { target: { value: 'Homepage ideas' } } );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	rejectSave( new Error( 'Try a different name.' ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'Couldn’t rename the chat. Try again.'
	);
	expect( input ).toHaveValue( 'Homepage ideas' );
	expect( getVisibleToasts() ).toHaveLength( 0 );
	fireEvent.change( input, { target: { value: 'Homepage notes' } } );
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	rejectSave( Object.assign( new Error( 'ENOSPC: no space left on device' ), { code: 'ENOSPC' } ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'Disk is full. Free up space and try again.'
	);
	await user.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await user.keyboard( '{Escape}' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	rejectSave( new Error( 'Try a different name.' ) );
	await waitFor( () =>
		expect( getVisibleToasts() ).toMatchObject( [ { title: 'Couldn’t rename the chat' } ] )
	);
	expect( getVisibleToasts()[ 0 ]?.description ).toBeUndefined();
	expect( save ).toHaveBeenCalledTimes( 3 );
} );
