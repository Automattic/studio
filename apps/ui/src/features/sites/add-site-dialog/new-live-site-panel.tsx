import { inspectBlueprint } from '@studio/blueprints';
import {
	Alert,
	AlertDescription,
	Button,
	Field,
	FieldDescription,
	FieldGroup,
	FieldLabel,
	Input,
	Spinner,
} from '@studio/ds';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { useConnector } from '@/data/core';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { useAddSite } from './context';
import styles from './style.module.css';

/**
 * Sets up a new site where the host has no local sites: a site on the user's WordPress.com
 * account, blank or from the chosen Blueprint, which stays unlaunched until they launch it.
 */
export function NewLiveSitePanel() {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const { formActions, isDialogOpen, placeNewSite, setProgress, source } = useAddSite();
	const blueprint = source.type === 'blueprint' ? source.blueprint : undefined;
	const formId = useId();
	const nameId = useId();
	const [ name, setName ] = useState(
		() =>
			( blueprint && ( inspectBlueprint( blueprint.blueprint ).siteTitle || blueprint.title ) ) ??
			''
	);
	const create = useMutation( {
		mutationFn: () =>
			connector.createLiveSite!(
				name.trim(),
				blueprint && typeof blueprint.source === 'object' && 'librarySlug' in blueprint.source
					? blueprint.source
					: undefined
			),
		onSuccess: ( siteId ) => {
			void placeNewSite( siteId );
			if ( isDialogOpen() ) void navigate( { to: '/sites/$siteId/new', params: { siteId } } );
		},
		// A site whose Blueprint failed was made all the same.
		onSettled: () => queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( 'wpcom' ) } ),
	} );
	const pending = create.isPending;
	const progress = blueprint
		? __(
				'Creating your site on WordPress.com and applying the Blueprint. This can take a few minutes…'
		  )
		: __( 'Creating your site on WordPress.com…' );
	useEffect( () => {
		setProgress( pending ? progress : null );
		return () => setProgress( null );
	}, [ pending, progress, setProgress ] );

	return (
		<form
			id={ formId }
			onSubmit={ ( event ) => {
				event.preventDefault();
				if ( name.trim() && ! pending ) create.mutate();
			} }
		>
			<FieldGroup>
				<Field>
					<FieldLabel htmlFor={ nameId }>{ __( 'Site name' ) }</FieldLabel>
					<Input
						id={ nameId }
						value={ name }
						disabled={ pending }
						autoFocus
						onChange={ ( event ) => setName( event.target.value ) }
					/>
					<FieldDescription>
						{ blueprint
							? sprintf(
									/* translators: %s: the name of a Blueprint. */
									__(
										'A new site on your WordPress.com account, from the %s Blueprint. It stays private until you launch it, and WordPress.com keeps it for a limited time until then.'
									),
									blueprint.title
							  )
							: __(
									'A new WordPress site on your WordPress.com account. It stays private until you launch it, and WordPress.com keeps it for a limited time until then.'
							  ) }
					</FieldDescription>
				</Field>
				{ pending && (
					<p className={ styles.progress } role="status" aria-live="polite">
						<Spinner aria-hidden="true" />
						{ progress }
					</p>
				) }
				{ create.error && (
					<Alert variant="destructive">
						<AlertDescription>{ create.error.message }</AlertDescription>
					</Alert>
				) }
			</FieldGroup>
			{ formActions &&
				createPortal(
					<Button
						type="submit"
						form={ formId }
						variant="accent"
						loadingMode="replace"
						loading={ pending }
						disabled={ ! name.trim() }
					>
						{ __( 'Add site' ) }
					</Button>,
					formActions
				) }
		</form>
	);
}
