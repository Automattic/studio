import { Button, TraceIcon, TraceLine, TraceTitle } from '@studio/ds';
import { FileIcon, GlobeIcon } from '@studio/ds/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useRef, useState, type ComponentProps } from 'react';
import { SESSIONS_QUERY_KEY, useConnector } from '@/data/core';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import { ChatLink } from '@/features/chats/markdown/chat-link';
import { TurnActivityLine } from '../trace';
import trace from '../trace/style.module.css';
import styles from './style.module.css';
import type { TurnActivity } from '../transcript-items';
import type { GalleryDestination, GalleryUpdate } from '@studio/agent/protocol/gallery-edit';

function useGalleryUndo( sessionId: string, onRestored?: ( id: string ) => void ) {
	const connector = useConnector();
	const preview = useSessionPreviewActions();
	const client = useQueryClient();
	const undo = useMutation( {
		mutationFn: ( id: string ) => connector.undoGalleryEdit!( sessionId, id ),
		onSuccess( restored, id ) {
			if ( ! restored ) return;
			onRestored?.( id );
			preview?.reload();
			void client.invalidateQueries( { queryKey: [ ...SESSIONS_QUERY_KEY, sessionId ] } );
		},
	} );
	const error = undo.isError
		? __( 'Couldn’t restore the original image. Try again.' )
		: undo.data === false
		? __( 'Couldn’t undo this edit. The site may have changed.' )
		: null;
	return { undo, error, canUndo: !! connector.undoGalleryEdit };
}

function summary( remaining: GalleryDestination[] ) {
	const count = remaining.length;
	if ( ! count ) return __( 'Image updates undone' );
	const pages = remaining.filter( ( d ) => d.kind === 'page' ).length;
	const posts = remaining.filter( ( d ) => d.kind === 'post' ).length;
	if ( pages === count ) {
		/* translators: %d: number of pages with updated images. */
		return sprintf( _n( 'Updated image on %d page', 'Updated images on %d pages', count ), count );
	}
	if ( posts === count ) {
		/* translators: %d: number of posts with updated images. */
		return sprintf( _n( 'Updated image on %d post', 'Updated images on %d posts', count ), count );
	}
	if ( pages + posts === count ) {
		return sprintf(
			/* translators: %1$s: page count, %2$s: post count. */
			__( 'Updated images on %1$s and %2$s' ),
			/* translators: %d: number of pages. */
			sprintf( _n( '%d page', '%d pages', pages ), pages ),
			/* translators: %d: number of posts. */
			sprintf( _n( '%d post', '%d posts', posts ), posts )
		);
	}
	/* translators: %d: number of places with updated images. */
	return sprintf( _n( 'Updated image in %d place', 'Updated images in %d places', count ), count );
}

function destinationName( destination: GalleryDestination ) {
	if ( 'title' in destination ) return destination.title.trim() || __( 'Untitled' );
	return destination.kind === 'logo' ? __( 'Site logo' ) : __( 'Site icon' );
}

export function GalleryEditActivity( {
	gallery,
	sessionId,
	disabled,
	...props
}: ComponentProps< typeof TurnActivityLine > & {
	gallery: NonNullable< TurnActivity[ 'gallery' ] >;
	sessionId: string;
	disabled: boolean;
} ) {
	const [ restored, setRestored ] = useState< string[] >( [] );
	const focus = useRef< string | null >( null );
	const { undo, canUndo, error } = useGalleryUndo( sessionId, ( id ) => {
		setRestored( ( ids ) => [ ...ids, id ] );
	} );
	const undone = new Set( [ ...gallery.undone, ...restored ] );
	const label = summary( gallery.destinations.filter( ( d ) => ! undone.has( d.id ) ) );
	const details = gallery.destinations.map( ( destination ) => {
		const { id } = destination;
		const name = destinationName( destination );
		const current = undo.variables === id;
		const href =
			'url' in destination && /^https?:\/\//i.test( destination.url ) ? destination.url : null;
		return (
			<div key={ id } data-trace-row>
				<TraceLine className={ styles.destination }>
					<TraceIcon className={ trace.toolIcon }>
						{ 'title' in destination ? <FileIcon /> : <GlobeIcon /> }
					</TraceIcon>
					<TraceTitle>{ href ? <ChatLink href={ href }>{ name }</ChatLink> : name }</TraceTitle>
					{ undone.has( id ) ? (
						<span
							role="status"
							tabIndex={ -1 }
							ref={ ( node ) => {
								if ( node && focus.current === id ) {
									focus.current = null;
									node.focus( { preventScroll: true } );
								}
							} }
						>
							{ __( 'Undone' ) }
						</span>
					) : (
						canUndo && (
							<Button
								variant="inline-text"
								size="inline"
								className={ styles.undo }
								aria-label={ sprintf(
									/* translators: %s: page, post or site setting. */
									__( 'Undo image update on %s' ),
									name
								) }
								disabled={ disabled || ( undo.isPending && ! current ) }
								loading={ current && undo.isPending }
								loadingMode="replace"
								loadingAnnouncement={ __( 'Restoring original image' ) }
								onFocus={ () => {
									focus.current = id;
								} }
								onBlur={ () => {
									focus.current = null;
								} }
								onClick={ () => undo.mutate( id ) }
							>
								{ __( 'Undo' ) }
							</Button>
						)
					) }
				</TraceLine>
				{ current && error && (
					<div role="alert" className={ styles.undoError }>
						{ error }
					</div>
				) }
			</div>
		);
	} );
	return (
		<>
			<TurnActivityLine { ...props } result={ { label, details } } />
			{ gallery.failed && (
				<div role="status" className={ styles.editStatus }>
					{ __( 'Some uses of the image couldn’t be updated.' ) }
				</div>
			) }
		</>
	);
}

export function GalleryEditStatus( {
	sessionId,
	update,
	undone,
	disabled,
}: {
	sessionId: string;
	update: GalleryUpdate;
	undone: boolean;
	disabled: boolean;
} ) {
	const { undo, error, canUndo } = useGalleryUndo( sessionId );
	const { count, change, failed } = update;
	const restored = undone || undo.data;
	const message = restored
		? __( 'Original image restored.' )
		: count
		? sprintf(
				/* translators: %d: number of places where the image was updated. */
				_n( 'Updated in %d place.', 'Updated in %d places.', count ),
				count
		  )
		: __( 'Saved to the Media Library.' );
	return (
		<div className={ styles.editStatus }>
			<span role="status">
				{ message }
				{ ! restored && failed && ' ' + __( 'Some uses of the image couldn’t be updated.' ) }
			</span>
			{ ! restored && change && canUndo && (
				<Button
					variant="inline-accent"
					size="inline"
					disabled={ disabled }
					loading={ undo.isPending }
					loadingMode="replace"
					loadingAnnouncement={ __( 'Restoring original image' ) }
					onClick={ () => undo.mutate( change.id ) }
				>
					{ __( 'Undo' ) }
				</Button>
			) }
			{ ! restored && error && <span role="alert">{ error }</span> }
		</div>
	);
}
