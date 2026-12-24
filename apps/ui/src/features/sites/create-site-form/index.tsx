import { DEFAULT_WORDPRESS_VERSION } from '@studio/common/constants';
import { getDomainNameValidationError } from '@studio/common/lib/domains';
import { validateAdminEmail, validateAdminUsername } from '@studio/common/lib/passwords';
import { getLatestVersionLabel } from '@studio/common/lib/wordpress-versions';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	DialogClose,
	CollapsiblePanel,
	Field,
	FieldContent,
	FieldDescription,
	FieldError,
	FieldGroup,
	FieldLabel,
	FieldTitle,
	Popover,
	Switch,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { ChevronDownIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useConnector } from '@/data/core';
import { useWordPressVersions } from '@/data/queries/use-wordpress-versions';
import {
	CertificateTrustNotice,
	getFileAccessOptions,
	getPhpVersionOptions,
	getWpVersionOptions,
	SelectField,
	TextField,
	validateAdminPassword,
	validateSiteName,
} from '@/features/sites/site-fields';
import { getFolderNameError, splitFolderPath } from './folder-path';
import {
	applyFormChange,
	applyInitialValues,
	createDefaultFormData,
	findOfferedWpVersion,
	getDefaultDatabaseName,
	getSubmittedValues,
	getSuggestedFields,
	INITIAL_VALUE_FIELDS,
	type CreateSiteFormDraft,
	type CreateSiteFormValues,
	type FormData,
} from './form-data';
import { PathField } from './path-field';
import styles from './style.module.css';
import { usePathAutoGenerate } from './use-path-auto-generate';
import type { SelectedSiteFolder } from '@/data/core';
import type { SiteFileAccess } from '@studio/common/lib/site-file-access';
import type { SupportedPHPVersion } from '@studio/common/types/php-versions';
import type { FormEvent, ReactNode } from 'react';

export type { CreateSiteFormDraft, CreateSiteFormValues } from './form-data';

export interface CreateSiteFormError {
	title: string;
	message: string;
	details?: string;
}

interface CreateSiteFormProps {
	selectedFolder?: SelectedSiteFolder;
	initialValues?: Partial< CreateSiteFormValues >;
	suggestedName?: string;
	existingDomainNames: string[];
	onSubmit: ( values: CreateSiteFormValues ) => void;
	submitLabel?: string;
	submittingLabel?: string;
	isSubmitting?: boolean;
	isSubmitDisabled?: boolean;
	isPreparingSubmit?: boolean;
	hasPreparationError?: boolean;
	requiresCustomDomain?: boolean;
	submitError?: string | CreateSiteFormError;
	children?: ReactNode;
	// Shown above the fields, for a message about the whole form.
	notice?: ReactNode;
	sourceControl?: ReactNode;
	actionsContainer?: HTMLElement | null;
	// Whether the folder already holds a WordPress site, which Studio adds as it is.
	onExistingChange?: ( existing: boolean ) => void;
	// Refuses a folder holding a WordPress site, for a site whose files come from elsewhere.
	requiresEmptyPath?: boolean;
	requiresExistingPath?: boolean;
	// Whether the site can run on the user's own MySQL server.
	allowsMysql?: boolean;
	resetPathKey?: number;
	onFolderChange?: ( folder: SelectedSiteFolder ) => void;
	// The fields edited in an earlier opening of the form, restored as edits.
	draft?: CreateSiteFormDraft;
	onDraftChange?: ( draft: CreateSiteFormDraft ) => void;
}

function getDatabaseOptions() {
	return [
		{
			value: 'sqlite',
			label: __( 'SQLite' ),
			description: __( 'A file in the site’s folder. No setup needed.' ),
		},
		{
			value: 'mysql',
			label: __( 'MySQL server' ),
			description: __(
				'A MySQL or MariaDB server you run. Checkpoints and preview links aren’t available yet.'
			),
		},
	];
}

export function CreateSiteForm( {
	selectedFolder,
	initialValues,
	suggestedName,
	existingDomainNames,
	onSubmit,
	submitLabel = __( 'Add site' ),
	submittingLabel = __( 'Adding site' ),
	isSubmitting,
	isSubmitDisabled,
	isPreparingSubmit,
	hasPreparationError,
	requiresCustomDomain,
	submitError,
	children,
	notice,
	sourceControl,
	actionsContainer,
	onExistingChange,
	requiresEmptyPath,
	requiresExistingPath,
	allowsMysql = true,
	resetPathKey,
	onFolderChange,
	draft,
	onDraftChange,
}: CreateSiteFormProps ) {
	const { localMachine } = useConnector().capabilities;
	const formId = useId();
	const advancedId = useId();
	const advancedPanelRef = useRef< HTMLDivElement >( null );
	const credentialsId = useId();
	const [ defaults ] = useState( createDefaultFormData );
	const suggestedFieldsRef = useRef( getSuggestedFields( initialValues ?? {} ) );
	const [ data, setData ] = useState< FormData >( () =>
		applyInitialValues(
			applyInitialValues( defaults, initialValues ?? {}, defaults ),
			draft ?? {},
			defaults
		)
	);
	const dirtyFieldsRef = useRef( getSuggestedFields( draft ?? {} ) );
	const [ isNameEdited, setIsNameEdited ] = useState( draft?.name !== undefined );
	const [ isNameFocused, setIsNameFocused ] = useState( false );
	const [ isSubmitQueued, setIsSubmitQueued ] = useState( false );
	const name = data.name.trim() || suggestedName || '';

	useEffect( () => {
		const values = initialValues ?? {};
		const suggestedFields = getSuggestedFields( values );
		const previousSuggestedFields = suggestedFieldsRef.current;
		if ( suggestedFields.size || previousSuggestedFields.size ) {
			setData( ( prev ) =>
				applyInitialValues(
					prev,
					values,
					defaults,
					previousSuggestedFields,
					dirtyFieldsRef.current,
					suggestedName
				)
			);
		}
		suggestedFieldsRef.current = suggestedFields;
	}, [ defaults, initialValues, suggestedName ] );

	const { data: wpVersions } = useWordPressVersions();
	const isOffline = useOffline();
	// While offline, "latest" is the only version installable without a
	// download, so it's forced.
	useEffect( () => {
		if ( ! isOffline && ! wpVersions?.length ) return;
		setData( ( prev ) => {
			if ( prev.wpVersion === DEFAULT_WORDPRESS_VERSION ) return prev;
			const wpVersion =
				( ! isOffline && findOfferedWpVersion( prev.wpVersion, wpVersions ) ) ||
				DEFAULT_WORDPRESS_VERSION;
			return wpVersion === prev.wpVersion ? prev : { ...prev, wpVersion };
		} );
	}, [ wpVersions, isOffline, data.wpVersion ] );
	const blueprintWpVersion = initialValues?.wpVersion;
	const unavailableWpVersion =
		! isOffline &&
		wpVersions?.length &&
		blueprintWpVersion &&
		blueprintWpVersion !== DEFAULT_WORDPRESS_VERSION &&
		! findOfferedWpVersion( blueprintWpVersion, wpVersions )
			? blueprintWpVersion
			: undefined;
	const wpVersionOptions = getWpVersionOptions( wpVersions, {
		autoUpdateVersion: getLatestVersionLabel( wpVersions ),
		offline: isOffline,
	} );
	const [ advanced, setAdvanced ] = useState( { open: false, attention: '' } );
	const [ credentialsOpen, setCredentialsOpen ] = useState( false );

	const handleChangePartial = useCallback( ( update: Partial< FormData > ) => {
		setData( ( prev ) => ( { ...prev, ...update } ) );
	}, [] );
	usePathAutoGenerate(
		{ ...data, name },
		handleChangePartial,
		!! isSubmitting,
		requiresEmptyPath,
		requiresExistingPath
	);

	const previousResetKey = useRef( resetPathKey );
	useEffect( () => {
		if ( previousResetKey.current === resetPathKey ) return;
		previousResetKey.current = resetPathKey;
		dirtyFieldsRef.current.delete( 'path' );
		setIsSubmitQueued( false );
		handleChangePartial( {
			path: '',
			hasCustomPath: false,
			matchSiteName: false,
			pathError: '',
			isWordPress: false,
			isPathPending: true,
		} );
	}, [ resetPathKey, handleChangePartial ] );

	const handleChange = useCallback(
		( update: Partial< FormData > ) => {
			setIsSubmitQueued( false );
			for ( const key of Object.keys( update ) ) {
				if ( INITIAL_VALUE_FIELDS.includes( key as keyof CreateSiteFormValues ) ) {
					dirtyFieldsRef.current.add( key as keyof CreateSiteFormValues );
				}
			}
			if ( update.name !== undefined ) setIsNameEdited( true );
			setData( ( prev ) => applyFormChange( prev, update, suggestedName ) );
		},
		[ suggestedName ]
	);

	useEffect( () => {
		if ( ! selectedFolder ) return;
		handleChange( {
			path: selectedFolder.path,
			hasCustomPath: true,
			matchSiteName: false,
			pathError: '',
			isWordPress: selectedFolder.isWordPress,
			isPathPending: false,
			...( selectedFolder.name && ! dirtyFieldsRef.current.has( 'name' )
				? { name: selectedFolder.name }
				: {} ),
		} );
	}, [ selectedFolder, handleChange ] );

	const existing = ! requiresEmptyPath && data.isWordPress && !! data.path && ! data.isPathPending;
	const pathError =
		( requiresEmptyPath && data.isWordPress
			? __(
					'Choose an empty folder to use a source. The selected folder already contains a WordPress site.'
			  )
			: data.pathError ) ||
		( ! data.isPathPending && ( data.hasCustomPath || name ) && ( ! data.matchSiteName || name )
			? getFolderNameError( splitFolderPath( data.path ).name )
			: '' );
	const { customDomain, enableHttps } = getSubmittedValues( data );
	const canUseMysql = localMachine && ! existing && allowsMysql;
	const usesMysql = canUseMysql && data.database === 'mysql';
	const advancedErrors = {
		dbHost: usesMysql && ! data.dbHost.trim() ? __( 'Enter the MySQL server.' ) : '',
		dbUser: usesMysql && ! data.dbUser.trim() ? __( 'Enter the MySQL user.' ) : '',
		adminUsername: validateAdminUsername( data.adminUsername ),
		adminPassword: validateAdminPassword( data.adminPassword ),
		adminEmail: validateAdminEmail( data.adminEmail ),
		customDomain: getDomainNameValidationError(
			!! customDomain || !! requiresCustomDomain,
			customDomain ?? '',
			existingDomainNames
		),
	};
	const nameError = validateSiteName( name );
	const errorCount = Object.values( advancedErrors ).filter( Boolean ).length;
	const advancedAttention = [
		requiresCustomDomain ? 'domain-required' : '',
		...Object.values( advancedErrors ),
	]
		.filter( Boolean )
		.join( '|' );
	if ( advancedAttention !== advanced.attention ) {
		setAdvanced( {
			open: advanced.open || !! advancedAttention,
			attention: advancedAttention,
		} );
	}
	// `isPathPending` is deliberately absent from `canSubmit`: it toggles on
	// every keystroke of the name field while the path auto-gen resolves, and
	// disabling the submit button on it makes the button blink. Submits that
	// land inside that window are queued and fired once the path resolves;
	// a queued submit looks like a real one, so the click gets feedback.
	const canSubmit =
		! nameError && ! pathError && ! errorCount && ! isSubmitting && ! isSubmitDisabled;
	// A queued submit shows as under way only while it can still fire: once the path
	// resolves with an error, the error and the idle button appear in the same render.
	const isQueueActive =
		isSubmitQueued && ! hasPreparationError && ( data.isPathPending || canSubmit );
	const canStartSubmit =
		canSubmit && ! isPreparingSubmit && ! ( hasPreparationError && data.isPathPending );
	const isBusy = !! isSubmitting || isQueueActive;
	const showAdvanced =
		! isBusy &&
		( advanced.open || ( advancedAttention !== advanced.attention && !! advancedAttention ) );
	useEffect( () => onExistingChange?.( existing ), [ existing, onExistingChange ] );
	const lastFolderReset = useRef( resetPathKey );
	useEffect( () => {
		if ( lastFolderReset.current !== resetPathKey ) {
			lastFolderReset.current = resetPathKey;
			return;
		}
		if ( existing && ! pathError )
			onFolderChange?.( {
				path: data.path,
				name: splitFolderPath( data.path ).name,
				isEmpty: false,
				isWordPress: true,
			} );
	}, [ existing, pathError, data.path, onFolderChange, resetPathKey ] );
	useEffect( () => {
		const values = {
			...getSubmittedValues( data ),
			name: data.name,
			customDomain: data.customDomain,
		};
		onDraftChange?.( {
			...Object.fromEntries(
				[ ...dirtyFieldsRef.current ].map( ( field ) => [ field, values[ field ] ] )
			),
			...( dirtyFieldsRef.current.has( 'path' ) ? { isWordPress: data.isWordPress } : {} ),
			...( dirtyFieldsRef.current.has( 'path' ) && data.matchSiteName
				? { matchSiteName: true }
				: {} ),
			...( data.database === 'mysql'
				? {
						databaseFields: {
							database: data.database,
							dbHost: data.dbHost,
							dbUser: data.dbUser,
							dbPassword: data.dbPassword,
							dbName: data.dbName,
						},
				  }
				: {} ),
		} );
	}, [ data, onDraftChange ] );

	const submitForm = () => {
		onSubmit( getSubmittedValues( data, suggestedName, usesMysql ) );
	};

	const handleSubmit = ( event: FormEvent ) => {
		event.preventDefault();
		if ( ! canStartSubmit || isSubmitQueued ) return;
		if ( data.isPathPending ) {
			setIsSubmitQueued( true );
			return;
		}
		submitForm();
	};

	useEffect( () => {
		if ( ! isSubmitQueued || ( isQueueActive && ( data.isPathPending || isPreparingSubmit ) ) )
			return;
		setIsSubmitQueued( false );
		if ( isQueueActive ) onSubmit( getSubmittedValues( data, suggestedName, usesMysql ) );
	}, [
		data,
		isSubmitQueued,
		isQueueActive,
		isPreparingSubmit,
		onSubmit,
		suggestedName,
		usesMysql,
	] );

	const wpVersionDescription =
		unavailableWpVersion &&
		sprintf(
			/* translators: %s: WordPress version, e.g. 5.9 */
			__( "This Blueprint asks for WordPress %s, which WordPress Studio can't install." ),
			unavailableWpVersion
		);
	const advancedLabel = __( 'Advanced' );
	const credentialsError =
		advancedErrors.adminUsername || advancedErrors.adminPassword || advancedErrors.adminEmail;
	const advancedTrigger = (
		<Button
			id={ `${ advancedId }-trigger` }
			variant="ghost"
			className={ styles.advancedTrigger }
			aria-expanded={ showAdvanced }
			aria-controls={ advancedId }
			aria-describedby={ ! showAdvanced && errorCount ? `${ advancedId }-error` : undefined }
			disabled={ isBusy }
			onClick={ ( event ) => {
				const trigger = event.currentTarget;
				setAdvanced( ( previous ) => ( { ...previous, open: ! showAdvanced } ) );
				if ( showAdvanced ) {
					setCredentialsOpen( false );
				} else {
					requestAnimationFrame( () => {
						if ( document.activeElement !== trigger ) return;
						advancedPanelRef.current
							?.querySelector< HTMLElement >( 'button:not(:disabled), input:not(:disabled)' )
							?.focus();
					} );
				}
			} }
		>
			{ advancedLabel }
			<ChevronDownIcon className={ styles.advancedChevron } aria-hidden="true" />
		</Button>
	);
	const advancedSettings = (
		<CollapsiblePanel
			ref={ advancedPanelRef }
			id={ advancedId }
			open={ showAdvanced }
			role="region"
			aria-labelledby={ `${ advancedId }-trigger` }
		>
			<FieldGroup className={ styles.advancedFields } inert={ isBusy || undefined }>
				{ existing ? null : wpVersionOptions ? (
					<SelectField
						label={ __( 'WordPress version' ) }
						description={ wpVersionDescription }
						value={ data.wpVersion }
						options={ wpVersionOptions }
						disabled={ isOffline }
						disabledReason={ __( 'Requires internet connection.' ) }
						onChange={ ( wpVersion ) => handleChange( { wpVersion } ) }
					/>
				) : (
					<TextField
						label={ __( 'WordPress version' ) }
						orientation="horizontal"
						controlClassName={ styles.advancedControl }
						placeholder={ DEFAULT_WORDPRESS_VERSION }
						value={ data.wpVersion }
						onChange={ ( event ) => handleChange( { wpVersion: event.target.value } ) }
					/>
				) }
				<SelectField
					label={ __( 'PHP version' ) }
					value={ data.phpVersion }
					options={ getPhpVersionOptions() }
					onChange={ ( phpVersion ) =>
						handleChange( { phpVersion: phpVersion as SupportedPHPVersion } )
					}
				/>
				<SelectField
					label={ __( 'File access' ) }
					value={ data.fileAccess }
					options={ getFileAccessOptions() }
					onChange={ ( fileAccess ) =>
						handleChange( { fileAccess: fileAccess as SiteFileAccess } )
					}
				/>
				{ canUseMysql && (
					<SelectField
						label={ __( 'Database' ) }
						value={ data.database }
						options={ getDatabaseOptions() }
						onChange={ ( database ) =>
							handleChange( { database: database as FormData[ 'database' ] } )
						}
					/>
				) }
				{ usesMysql && (
					<>
						<TextField
							label={ __( 'MySQL server' ) }
							orientation="horizontal"
							controlClassName={ styles.advancedControl }
							value={ data.dbHost }
							placeholder="127.0.0.1:3306"
							error={ advancedErrors.dbHost }
							required
							onChange={ ( event ) => handleChange( { dbHost: event.target.value } ) }
						/>
						<TextField
							label={ __( 'MySQL user' ) }
							orientation="horizontal"
							controlClassName={ styles.advancedControl }
							value={ data.dbUser }
							error={ advancedErrors.dbUser }
							autoComplete="off"
							required
							onChange={ ( event ) => handleChange( { dbUser: event.target.value } ) }
						/>
						<TextField
							label={ __( 'MySQL password' ) }
							orientation="horizontal"
							controlClassName={ styles.advancedControl }
							type="password"
							value={ data.dbPassword }
							autoComplete="off"
							onChange={ ( event ) => handleChange( { dbPassword: event.target.value } ) }
						/>
						<TextField
							label={ __( 'Database name' ) }
							orientation="horizontal"
							controlClassName={ styles.advancedControl }
							value={ data.dbName }
							placeholder={ getDefaultDatabaseName( name ) }
							description={ __( 'Created on the server if it doesn’t exist.' ) }
							onChange={ ( event ) => handleChange( { dbName: event.target.value } ) }
						/>
					</>
				) }
				{ ! existing && (
					<>
						<Field orientation="horizontal" aria-labelledby={ credentialsId }>
							<FieldContent>
								<FieldTitle id={ credentialsId }>{ __( 'WordPress credentials' ) }</FieldTitle>
								{ ! credentialsOpen && (
									<FieldError id={ `${ credentialsId }-error` }>{ credentialsError }</FieldError>
								) }
							</FieldContent>
							<Popover.Root
								open={ showAdvanced && credentialsOpen }
								onOpenChange={ setCredentialsOpen }
							>
								<Popover.Trigger
									render={
										<Button
											aria-describedby={
												credentialsError && ! credentialsOpen
													? `${ credentialsId }-error`
													: undefined
											}
										/>
									}
								>
									{ __( 'Change' ) }
								</Popover.Trigger>
								<Popover.Popup
									aria-label={ __( 'WordPress credentials' ) }
									className={ styles.credentialsPopup }
									side="right"
									align="start"
									sideOffset={ 16 }
								>
									<FieldGroup className={ styles.advancedFields }>
										<TextField
											label={ __( 'Username' ) }
											orientation="horizontal"
											controlClassName={ styles.advancedControl }
											value={ data.adminUsername }
											error={ advancedErrors.adminUsername }
											autoComplete="off"
											required
											onChange={ ( event ) =>
												handleChange( { adminUsername: event.target.value } )
											}
										/>
										<TextField
											label={ __( 'Password' ) }
											orientation="horizontal"
											controlClassName={ styles.advancedControl }
											type="password"
											value={ data.adminPassword }
											error={ advancedErrors.adminPassword }
											autoComplete="new-password"
											required
											onChange={ ( event ) =>
												handleChange( { adminPassword: event.target.value } )
											}
										/>
										<TextField
											label={ __( 'Email' ) }
											orientation="horizontal"
											controlClassName={ styles.advancedControl }
											type="email"
											value={ data.adminEmail }
											error={ advancedErrors.adminEmail }
											required
											onChange={ ( event ) => handleChange( { adminEmail: event.target.value } ) }
										/>
									</FieldGroup>
								</Popover.Popup>
							</Popover.Root>
						</Field>
						{ localMachine && (
							<TextField
								label={ __( 'Domain name' ) }
								controlClassName={ styles.domainControls }
								value={ data.customDomain }
								placeholder="localhost"
								error={ advancedErrors.customDomain }
								description={
									requiresCustomDomain
										? __( 'This Blueprint requires a custom domain.' )
										: undefined
								}
								onChange={ ( event ) => handleChange( { customDomain: event.target.value } ) }
								action={
									<FieldLabel htmlFor={ `${ formId }-https` } className={ styles.httpsToggle }>
										{ __( 'HTTPS' ) }
										<Switch
											id={ `${ formId }-https` }
											aria-label={ __( 'Enable HTTPS' ) }
											checked={ enableHttps }
											disabled={ ! customDomain || !! advancedErrors.customDomain }
											onCheckedChange={ ( checked ) => handleChange( { enableHttps: checked } ) }
										/>
									</FieldLabel>
								}
							/>
						) }
						{ localMachine && enableHttps && (
							<FieldDescription className={ styles.certificateNotice }>
								<CertificateTrustNotice />
							</FieldDescription>
						) }
					</>
				) }
			</FieldGroup>
		</CollapsiblePanel>
	);
	const actions = (
		<>
			{ advancedTrigger }
			{ actionsContainer && (
				<DialogClose render={ <Button /> } disabled={ isBusy }>
					{ __( 'Cancel' ) }
				</DialogClose>
			) }
			<Button
				variant="accent"
				type="submit"
				form={ formId }
				disabled={ ! canStartSubmit || isQueueActive }
				loadingMode="replace"
				loading={ isBusy }
				loadingAnnouncement={ submittingLabel }
				data-testid="create-site-submit"
			>
				{ submitLabel }
			</Button>
		</>
	);

	return (
		<form id={ formId } className={ styles.form } onSubmit={ handleSubmit }>
			<FieldGroup className={ styles.panel }>
				{ notice }
				<TextField
					label={ __( 'Site name' ) }
					value={ data.name }
					placeholder={ suggestedName }
					onChange={ ( event ) => handleChange( { name: event.target.value } ) }
					onFocus={ () => setIsNameFocused( true ) }
					onBlur={ () => setIsNameFocused( false ) }
					error={ isNameEdited && ! isNameFocused ? nameError : undefined }
					required={ ! suggestedName }
					autoFocus
				/>

				{ children }

				{ localMachine && (
					<PathField
						data={ { ...data, name } }
						error={ pathError }
						requiresEmptyPath={ requiresEmptyPath }
						requiresExistingPath={ requiresExistingPath }
						disabled={ isBusy }
						onChange={ handleChange }
					/>
				) }

				{ sourceControl }

				{ advancedSettings }

				{ ! showAdvanced && errorCount ? (
					<FieldError id={ `${ advancedId }-error` }>
						{ __( 'Review the advanced settings to finish creating your site.' ) }
					</FieldError>
				) : null }

				{ submitError && (
					<Alert variant="destructive">
						{ typeof submitError === 'string' ? (
							<AlertDescription>{ submitError }</AlertDescription>
						) : (
							<>
								<AlertTitle>{ submitError.title }</AlertTitle>
								<AlertDescription>
									{ submitError.message }
									{ submitError.details && (
										<details className={ styles.submitErrorDetails }>
											<summary>{ __( 'View technical details' ) }</summary>
											<pre>{ submitError.details }</pre>
										</details>
									) }
								</AlertDescription>
							</>
						) }
					</Alert>
				) }
			</FieldGroup>

			{ actionsContainer === undefined ? (
				<div className={ styles.actions }>{ actions }</div>
			) : actionsContainer ? (
				createPortal( actions, actionsContainer )
			) : null }
		</form>
	);
}
