import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { PreviewFrame, PreviewImage, Button } from '@studio/ds';
import { ExternalLinkIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useConnector } from '@/data/core';
import { toSelectedBlueprint } from '@/features/sites/blueprint-selection';
import { getBlueprintPreviewUrl } from './blueprint-catalog';
import styles from './blueprint-gallery.module.css';
import { useAddSite } from './context';
import dialogStyles from './style.module.css';
import type { SelectedBlueprint } from '@/features/sites/blueprint-selection';
import type { LibraryBlueprint } from '@studio/blueprints';

export function BlueprintDetails( {
	blueprint,
	useCase,
	choosingBlueprint,
	busy,
	onSelect,
}: {
	blueprint: LibraryBlueprint;
	useCase?: string;
	choosingBlueprint: boolean;
	busy: boolean;
	onSelect: ( blueprint: SelectedBlueprint ) => void;
} ) {
	const screenshots = blueprint.images?.length
		? blueprint.images
		: [ { url: blueprint.image, alt: '' } ];
	const connector = useConnector();
	const { actions } = useAddSite();
	const createButton = useRef< HTMLButtonElement >( null );

	useEffect( () => {
		createButton.current?.focus();
	}, [ actions ] );

	// "Add site" creates the site at once, so the downloads start here, while the user reads.
	useEffect( () => {
		connector.prefetchBlueprintPackages?.( blueprint.blueprint );
	}, [ connector, blueprint ] );

	return (
		<>
			{ actions
				? createPortal(
						<>
							<div className={ dialogStyles.progress } role="status">
								{ busy ? __( 'Adding site…' ) : null }
							</div>
							<Button
								disabled={ busy }
								onClick={ () => {
									void connector
										.trackEvent( TRACKS_EVENTS.BLUEPRINT_PREVIEW_IN_BROWSER, {
											blueprint_slug: blueprint.slug,
											...( useCase ? { use_case: useCase } : {} ),
											placement: 'add_site_blueprint_details',
										} )
										.catch( () => undefined );
									void connector.openExternalUrl( getBlueprintPreviewUrl( blueprint ) );
								} }
							>
								<ExternalLinkIcon data-icon="inline-start" />
								{ __( 'Preview in browser' ) }
							</Button>
							<Button
								ref={ createButton }
								data-tour="create-blueprint"
								variant="accent"
								loadingMode="replace"
								loading={ busy }
								onClick={ () => {
									void connector
										.trackEvent( TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT, {
											blueprint_slug: blueprint.slug,
											...( useCase ? { use_case: useCase } : {} ),
											placement: 'add_site_blueprint_details',
										} )
										.catch( () => undefined );
									onSelect( toSelectedBlueprint( blueprint ) );
								} }
							>
								{ choosingBlueprint ? __( 'Use Blueprint' ) : __( 'Add site' ) }
							</Button>
						</>,
						actions
				  )
				: null }
			<div className={ styles.details }>
				<div className={ styles.screenshots }>
					{ screenshots.map( ( { url, alt }, index ) => (
						<PreviewFrame key={ `${ index }-${ url }` }>
							<PreviewImage
								src={ url }
								alt={
									alt ||
									sprintf(
										// translators: %1$s is a Blueprint name, %2$d is the screenshot number.
										index === 0 ? __( '%s screenshot' ) : __( '%1$s screenshot %2$d' ),
										blueprint.title,
										index + 1
									)
								}
							/>
						</PreviewFrame>
					) ) }
				</div>
			</div>
		</>
	);
}
