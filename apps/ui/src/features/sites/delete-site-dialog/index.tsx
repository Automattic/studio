import {
	Button,
	Checkbox,
	AlertDialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldLabel,
	IconButton,
} from '@studio/ds';
import { XIcon } from '@studio/ds/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { showToast } from '@/data/app-messages';
import { useSiteThumbnail } from '@/data/queries/use-site-thumbnail';
import { useDeleteSite } from '@/data/queries/use-sites';
import { getSiteDisplayName } from '@/data/site-display-name';
import { SiteCard } from '@/features/site-card';
import { getSiteUrl } from '@/features/sites/get-site-url';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { ReactNode } from 'react';

interface DeleteSiteDialogProps {
	sites: SiteDetails[];
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	onDeleted?: ( siteIds: string[] ) => void;
}

function LocalSiteCard( { site, actions }: { site: SiteDetails; actions?: ReactNode } ) {
	const thumbnail = useSiteThumbnail( site.id );
	return (
		<SiteCard
			title={ getSiteDisplayName( site.name ) }
			description={ getSiteUrl( site )
				.replace( /^https?:\/\//, '' )
				.replace( /\/$/, '' ) }
			thumbnailUrl={ thumbnail.data }
			actions={ actions }
		/>
	);
}

export function DeleteSiteDialog( {
	sites,
	open,
	onOpenChange,
	onDeleted,
}: DeleteSiteDialogProps ) {
	const deleteSite = useDeleteSite();
	const [ deleteFiles, setDeleteFiles ] = useState( false );
	const active = useRef< symbol | null >( null );
	const [ pending, setPending ] = useState( false );
	const [ error, setError ] = useState< string >();
	const cancelRef = useRef< HTMLButtonElement >( null );
	const deleteFilesId = useId();
	const [ excludedIds, setExcludedIds ] = useState< string[] >( [] );
	const listRef = useRef< HTMLUListElement >( null );
	const focusIndex = useRef< number | null >( null );
	const includedSites = sites.filter( ( site ) => ! excludedIds.includes( site.id ) );
	const count = includedSites.length;

	useLayoutEffect( () => {
		if ( focusIndex.current === null ) {
			return;
		}
		const buttons = listRef.current?.querySelectorAll< HTMLButtonElement >( 'button' );
		const next = buttons?.[ Math.min( focusIndex.current, buttons.length - 1 ) ];
		( next ?? cancelRef.current )?.focus();
		focusIndex.current = null;
	}, [ excludedIds ] );

	// One at a time, so a failure leaves the rest deleted and is reported.
	const handleConfirm = async () => {
		const operation = Symbol();
		active.current = operation;
		setPending( true );
		setError( undefined );
		const errors: string[] = [];
		const deletedIds: string[] = [];
		for ( const site of includedSites ) {
			try {
				const { warnings } = await deleteSite.mutateAsync( { id: site.id, deleteFiles } );
				deletedIds.push( site.id );
				for ( const warning of warnings ) {
					showToast( {
						intent: 'warning',
						title: __( 'Site files left on disk' ),
						description: warning,
						durationMs: 0,
					} );
				}
			} catch ( err ) {
				errors.push( ( err as Error )?.message );
			}
		}
		setPending( false );
		if ( errors.length < count ) {
			onDeleted?.( deletedIds );
		}
		if ( ! errors.length ) {
			if ( active.current === operation ) onOpenChange( false );
			return;
		}
		const reason = errors.find( Boolean ) ?? __( 'Unable to delete the site. Please try again.' );
		const message =
			count === 1
				? reason
				: sprintf(
						/* translators: 1: sites deleted, 2: sites selected, 3: sites that failed, 4: the first error. */
						__( '%1$d of %2$d sites deleted. %3$d failed: %4$s' ),
						count - errors.length,
						count,
						errors.length,
						reason
				  );
		if ( active.current === operation ) setError( message );
		else showToast( { intent: 'error', title: message } );
	};

	return (
		<AlertDialog
			open={ open }
			onOpenChange={ ( next ) => {
				if ( ! next ) active.current = null;
				onOpenChange( next );
			} }
			onOpenChangeComplete={ ( next ) => {
				if ( ! next ) {
					setDeleteFiles( false );
					setExcludedIds( [] );
					setError( undefined );
				}
			} }
		>
			<DialogContent layout="compact" initialFocus={ cancelRef }>
				<DialogHeader>
					<DialogTitle>
						{ count === 1
							? /* translators: %s: site name. */
							  sprintf( __( 'Remove %s?' ), getSiteDisplayName( includedSites[ 0 ].name ) )
							: sprintf(
									/* translators: %d: number of sites. */
									_n(
										'Remove %d site from WordPress Studio?',
										'Remove %d sites from WordPress Studio?',
										count
									),
									count
							  ) }
					</DialogTitle>
					<DialogDescription>
						{ count === 1
							? __( 'Removing this site deletes its chats and shared previews.' )
							: __( 'Removing these sites deletes their chats and shared previews.' ) }
					</DialogDescription>
				</DialogHeader>
				<ul ref={ listRef } className={ styles.sites }>
					{ includedSites.map( ( site, index ) => (
						<li key={ site.id }>
							<LocalSiteCard
								site={ site }
								actions={
									count > 1 ? (
										<IconButton
											icon={ <XIcon /> }
											label={ sprintf(
												/* translators: %s: site name. */
												__( 'Exclude “%s” from removal' ),
												getSiteDisplayName( site.name )
											) }
											disabled={ pending }
											onClick={ () => {
												focusIndex.current = index;
												setExcludedIds( ( ids ) => [ ...ids, site.id ] );
											} }
										/>
									) : undefined
								}
							/>
						</li>
					) ) }
				</ul>
				<Field orientation="horizontal">
					<Checkbox
						id={ deleteFilesId }
						checked={ deleteFiles }
						onCheckedChange={ setDeleteFiles }
						disabled={ pending }
					/>
					<FieldLabel htmlFor={ deleteFilesId } tone="muted">
						{ includedSites.every( ( site ) => site.databaseEngine === 'mysql' )
							? __( 'Also move files to Trash' )
							: __( 'Also move files and database to Trash' ) }
					</FieldLabel>
				</Field>
				{ includedSites.some( ( site ) => site.databaseEngine === 'mysql' ) && (
					<p className={ styles.note }>{ __( 'MySQL databases stay on your server.' ) }</p>
				) }
				{ error ? (
					<p role="alert" className={ styles.error }>
						{ error }
					</p>
				) : null }
				<DialogFooter>
					<Button ref={ cancelRef } disabled={ pending } onClick={ () => onOpenChange( false ) }>
						{ __( 'Cancel' ) }
					</Button>
					<Button variant="destructive" loading={ pending } onClick={ () => void handleConfirm() }>
						{ _n( 'Remove site', 'Remove sites', count ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}
