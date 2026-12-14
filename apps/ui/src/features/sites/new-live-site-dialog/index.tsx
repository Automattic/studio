import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldLabel,
	Input,
	Spinner,
} from '@studio/ds';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useId, useState } from 'react';
import { useConnector } from '@/data/core';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { sitePinKey, useSidebarPins } from '@/data/queries/use-sidebar-pins';
import { LIVE_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import styles from './style.module.css';

type Status = Parameters<
	Parameters< NonNullable< ReturnType< typeof useConnector >[ 'createLiveSite' ] > >[ 1 ]
>[ 0 ];

const getStatusMessage = ( status: Status ) =>
	( {
		uploading: __( 'Uploading the starter site…' ),
		creating: __( 'Creating your site on WordPress.com…' ),
		finishing: __( 'Finishing up…' ),
	} )[ status ];

/**
 * Add site where the host has no local sites: a new site on the user's WordPress.com account,
 * which stays unlaunched until they launch it. Opened by the `addSite` search param.
 */
export function NewLiveSiteDialog() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const { addSite, pin, settings } = useSearch( { strict: false } ) as {
		addSite?: string;
		pin?: true;
		settings?: string;
	};
	const { togglePin } = useSidebarPins();
	const nameId = useId();
	const [ name, setName ] = useState( '' );
	const [ status, setStatus ] = useState< Status >();
	const close = () =>
		void navigate( {
			to: '.',
			state: true,
			search: ( { addSite: _section, pin: _pin, ...rest }: Record< string, unknown > ) => rest,
			replace: true,
		} );
	const create = useMutation( {
		mutationFn: () => connector.createLiveSite!( name.trim(), setStatus ),
		onSuccess: async ( siteId ) => {
			await Promise.all( [
				queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( 'wpcom' ) } ),
				queryClient.invalidateQueries( { queryKey: LIVE_SITES_QUERY_KEY } ),
			] );
			if ( pin ) {
				togglePin( sitePinKey( siteId ) );
			}
			setName( '' );
			void navigate( { to: '/sites/$siteId/new', params: { siteId } } );
		},
		onSettled: () => setStatus( undefined ),
	} );
	const pending = create.isPending;

	return (
		<Dialog
			open={ !! addSite && ! settings }
			disablePointerDismissal={ pending }
			onOpenChange={ ( open ) => ! open && ! pending && close() }
		>
			<DialogContent layout="compact">
				<form
					className={ styles.form }
					onSubmit={ ( event ) => {
						event.preventDefault();
						if ( name.trim() && ! pending ) create.mutate();
					} }
				>
					<DialogHeader>
						<DialogTitle>{ __( 'Add site' ) }</DialogTitle>
						<DialogDescription>
							{ __(
								'A new WordPress site on your WordPress.com account. It stays private until you launch it, and WordPress.com keeps it for a limited time until then.'
							) }
						</DialogDescription>
					</DialogHeader>
					<Field>
						<FieldLabel htmlFor={ nameId }>{ __( 'Site name' ) }</FieldLabel>
						<Input
							id={ nameId }
							value={ name }
							disabled={ pending }
							onChange={ ( event ) => setName( event.target.value ) }
						/>
					</Field>
					{ status && (
						<p className={ styles.progress } role="status" aria-live="polite">
							<Spinner aria-hidden="true" />
							{ getStatusMessage( status ) }
						</p>
					) }
					{ create.error && <p role="alert">{ create.error.message }</p> }
					<DialogFooter>
						<Button type="button" disabled={ pending } onClick={ close }>
							{ __( 'Cancel' ) }
						</Button>
						<Button
							type="submit"
							variant="accent"
							loadingMode="replace"
							loading={ pending }
							disabled={ ! name.trim() }
						>
							{ __( 'Add site' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
