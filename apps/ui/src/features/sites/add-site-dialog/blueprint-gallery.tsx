import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import {
	Button,
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	PreviewFrame,
	PreviewImage,
	Spinner,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { PlusIcon, SparklesIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef } from 'react';
import { clearToast, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useBlueprints } from '@/data/queries/use-blueprints';
import { compareBlueprintOrder } from './blueprint-catalog';
import styles from './blueprint-gallery.module.css';
import dialogStyles from './style.module.css';
import type { LibraryBlueprint } from '@studio/blueprints';

export function BlueprintGallery( {
	useCase,
	focusSlug,
	onClearFilters,
	onBlank,
	onView,
}: {
	useCase?: string;
	// The Blueprint to focus, when coming back from its details.
	focusSlug?: string;
	onClearFilters: () => void;
	onBlank: () => void;
	onView: ( blueprint: LibraryBlueprint ) => void;
} ) {
	const connector = useConnector();
	const isOffline = useOffline();
	const root = useRef< HTMLDivElement >( null );
	const { data: blueprints, isLoading, isFetched, isSuccess, refetch } = useBlueprints();
	const items = ( blueprints ?? [] )
		.filter(
			( blueprint ) =>
				! useCase || blueprint.categories?.some( ( category ) => category.slug === useCase )
		)
		.sort( compareBlueprintOrder );

	const unavailable = ! blueprints?.length && ( isOffline || ( isFetched && ! isSuccess ) );
	useEffect( () => {
		if ( ! unavailable ) return;
		const id = toast.error( __( 'Couldn’t load Blueprints' ), {
			id: 'blueprints-load-error',
			description: isOffline ? __( 'Reconnect to the internet to load Blueprints.' ) : undefined,
			action: isOffline
				? undefined
				: {
						label: __( 'Try again' ),
						dismissOnSuccess: false,
						onClick: async () => {
							await refetch();
						},
				  },
		} );
		return () => clearToast( id );
	}, [ unavailable, isOffline, refetch ] );

	useEffect( () => {
		root.current
			?.querySelector< HTMLElement >(
				focusSlug ? `[data-blueprint-slug="${ focusSlug }"]` : '[data-start-blank]'
			)
			?.focus( { preventScroll: ! focusSlug } );
	}, [ focusSlug, isLoading ] );

	if ( isLoading && ! isFetched ) {
		return (
			<div className={ dialogStyles.loading }>
				<Spinner aria-label={ __( 'Loading sites…' ) } />
			</div>
		);
	}

	return (
		<div ref={ root } className={ styles.root }>
			<div className={ styles.grid }>
				{ ! useCase ? (
					<button
						type="button"
						className={ styles.card }
						data-start-blank
						data-tour="create"
						aria-label={ __( 'Start with Blank site' ) }
						onClick={ () => {
							void connector
								.trackEvent( TRACKS_EVENTS.BLANK_SITE_SELECTED, {
									placement: 'add_site_blueprint_gallery',
								} )
								.catch( () => undefined );
							onBlank();
						} }
					>
						<PreviewFrame className={ styles.blank }>
							<span className={ styles.blankIcon }>
								<PlusIcon />
							</span>
						</PreviewFrame>
						<span className={ styles.cardTitle }>{ __( 'Blank site' ) }</span>
					</button>
				) : null }
				{ ! useCase && ! connector.capabilities.localMachine && connector.createLiveSite && (
					<a className={ styles.card } href="/new">
						<PreviewFrame className={ styles.blank }>
							<span className={ styles.blankIcon }>
								<SparklesIcon />
							</span>
						</PreviewFrame>
						<span className={ styles.cardTitle }>{ __( 'Build with AI' ) }</span>
					</a>
				) }
				{ items.map( ( blueprint, index ) => (
					<button
						key={ blueprint.slug }
						type="button"
						className={ styles.card }
						data-blueprint-slug={ blueprint.slug }
						data-tour={ index === 0 ? 'create-design' : undefined }
						aria-label={ sprintf(
							// translators: %s is a Blueprint name.
							__( 'View %s' ),
							blueprint.title
						) }
						onClick={ () => {
							void connector
								.trackEvent( TRACKS_EVENTS.BLUEPRINT_VIEWED, {
									blueprint_slug: blueprint.slug,
									...( useCase ? { use_case: useCase } : {} ),
								} )
								.catch( () => undefined );
							onView( blueprint );
						} }
					>
						<span className={ styles.thumbnail }>
							<PreviewFrame className={ styles.thumbnailFrame }>
								<PreviewImage
									src={ blueprint.image }
									alt={ sprintf(
										// translators: %s is a Blueprint name.
										__( '%s preview' ),
										blueprint.title
									) }
									className={ styles.image }
								/>
							</PreviewFrame>
							<span className={ styles.action } aria-hidden="true">
								<span className={ styles.actionLabel }>{ __( 'View Blueprint' ) }</span>
							</span>
						</span>
						<span className={ styles.cardTitle }>{ blueprint.title }</span>
					</button>
				) ) }
			</div>
			{ isSuccess && useCase && ! items.length ? (
				<Empty>
					<EmptyHeader>
						<EmptyDescription>{ __( 'No matching sites.' ) }</EmptyDescription>
					</EmptyHeader>
					<EmptyContent>
						<Button onClick={ onClearFilters }>{ __( 'Clear filters' ) }</Button>
					</EmptyContent>
				</Empty>
			) : null }
		</div>
	);
}
