import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { __ } from '@wordpress/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '@/data/app-messages';
import { useExistingCustomDomains } from '@/data/queries/use-create-site-helpers';
import { useCreateSite } from '@/data/queries/use-sites';
import { CreateSiteForm } from '@/features/sites/create-site-form';
import { usePendingSiteFolder } from '@/features/sites/pending-site-folder';
import { useAddSite } from './context';
import styles from './import-panel.module.css';
import { SetupSourceField } from './setup-source-field';
import { getStaticSiteName, isStaticSiteUrl } from './static-site-source';
import { useSetupPrompt } from './use-setup-prompt';
import type { CreateSiteFormError, CreateSiteFormValues } from '@/features/sites/create-site-form';

/**
 * Creates a site from a static HTML folder or a website URL. The CLI's
 * `site create --from` does the import, so a failed import is resumed or
 * cleaned up by the CLI, not here.
 */
export function StaticImportPanel( { source, name }: { source: string; name: string } ) {
	const {
		isDialogOpen,
		setProgress,
		placeNewSite,
		formActions,
		isBlueprintValid,
		setupDraft,
		setSetupDraft,
	} = useAddSite();
	const [ restoredDraft ] = useState( setupDraft );
	const selectedFolder = usePendingSiteFolder();
	const existingDomainNames = useExistingCustomDomains();
	const createSite = useCreateSite();

	const [ submitError, setVisibleError ] = useState< CreateSiteFormError | null >( null );
	const setSubmitError = ( error: CreateSiteFormError | null ) => {
		if ( isDialogOpen() ) setVisibleError( error );
		else if ( error ) toast.error( error.title, { description: error.message } );
	};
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
		setSubmitError( null );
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
			await prompt.finish( site.id );
		} catch ( error ) {
			setSubmitError( {
				title: __( 'WordPress Studio could not import this static site.' ),
				message: isUrl
					? __( 'Check that the website is reachable, then try again or choose another source.' )
					: __(
							'Check that the folder is still available and contains HTML files, then try again or choose another source.'
					  ),
				details: getErrorMessage( error ) ?? __( 'Failed to import site. Please try again.' ),
			} );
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
				submitError={ submitError ?? undefined }
				isSubmitDisabled={ prompt.isAttachingImage || ! isBlueprintValid }
				requiresEmptyPath
				draft={ restoredDraft }
				onDraftChange={ setSetupDraft }
				sourceControl={ <SetupSourceField disabled={ isWorking } /> }
			>
				{ prompt.field }
			</CreateSiteForm>
		</div>
	);
}
