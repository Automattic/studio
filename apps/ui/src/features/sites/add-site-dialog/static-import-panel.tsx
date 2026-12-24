import { useQueryClient } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SITES_QUERY_KEY, useCreateSite } from '@/data/queries/use-sites';
import { useExistingCustomDomains } from '@/data/queries/use-create-site-helpers';
import { CreateSiteForm } from '@/features/sites/create-site-form';
import { usePendingSiteFolder } from '@/features/sites/pending-site-folder';
import { useAddSite } from './context';
import styles from './import-panel.module.css';
import { SetupSourceField } from './setup-source-field';
import { getStaticSiteName, isStaticSiteUrl } from './static-site-source';
import { useSetupPrompt } from './use-setup-prompt';
import type { CreateSiteFormValues } from '@/features/sites/create-site-form';

/**
 * Creates a site from a static HTML folder or a website URL. The CLI's
 * `site create --from` does the import, so a failed import is resumed or
 * cleaned up by the CLI, not here. `useCreateSite` reports the failure.
 */
export function StaticImportPanel( { source, name }: { source: string; name: string } ) {
	const { setProgress, placeNewSite, formActions, isBlueprintValid, setupDraft, setSetupDraft } =
		useAddSite();
	const [ restoredDraft ] = useState( setupDraft );
	const selectedFolder = usePendingSiteFolder();
	const existingDomainNames = useExistingCustomDomains();
	const createSite = useCreateSite();
	const queryClient = useQueryClient();
	const [ isWorking, setIsWorking ] = useState( false );
	const isWorkingRef = useRef( false );
	const prompt = useSetupPrompt( { busy: isWorking } );

	useEffect( () => () => setProgress( null ), [ setProgress ] );

	const isUrl = isStaticSiteUrl( source );
	const handleSubmit = async ( values: CreateSiteFormValues ) => {
		if ( isWorkingRef.current || prompt.hasCreatedSite() ) return;
		prompt.capture();
		isWorkingRef.current = true;
		setIsWorking( true );
		setProgress(
			isUrl
				? __( 'Capturing and importing the website… This can take a few minutes.' )
				: __( 'Importing static site…' )
		);
		try {
			const site = await createSite.mutateAsync( {
				name: values.name,
				path: values.path,
				phpVersion: values.phpVersion,
				fileAccess: values.fileAccess,
				wpVersion: values.wpVersion,
				customDomain: values.customDomain,
				enableHttps: values.enableHttps,
				adminUsername: values.adminUsername || undefined,
				adminPassword: values.adminPassword || undefined,
				adminEmail: values.adminEmail || undefined,
				staticImportSource: source,
			} );
			placeNewSite( site.id );
			await prompt.finish( site );
		} catch {
			// A failure once the importer has started keeps the site so the import can resume.
			void queryClient.invalidateQueries( { queryKey: SITES_QUERY_KEY } );
		} finally {
			isWorkingRef.current = false;
			setIsWorking( false );
			setProgress( null );
		}
	};

	const initialValues = useMemo< Partial< CreateSiteFormValues > >(
		() => ( { name: name || getStaticSiteName( source ) || __( 'Imported site' ) } ),
		[ name, source ]
	);

	if ( prompt.recovery ) return prompt.recovery;
	return (
		<div className={ styles.page }>
			<CreateSiteForm
				selectedFolder={ selectedFolder }
				actionsContainer={ formActions }
				initialValues={ initialValues }
				existingDomainNames={ existingDomainNames }
				onSubmit={ handleSubmit }
				isSubmitting={ isWorking }
				isPreparingSubmit={ prompt.isAttachingFile }
				hasPreparationError={ prompt.hasAttachmentError }
				isSubmitDisabled={ ! isBlueprintValid }
				requiresEmptyPath
				allowsMysql={ false }
				draft={ restoredDraft }
				onDraftChange={ setSetupDraft }
				sourceControl={ <SetupSourceField disabled={ isWorking } /> }
			>
				{ prompt.field }
			</CreateSiteForm>
		</div>
	);
}
