import { getErrorMessage } from '@studio/common/lib/error-formatting';
import {
	Button,
	DropZone,
	Field,
	FieldTitle,
	IconButton,
	Menu,
	PreviewFrame,
	PreviewImage,
} from '@studio/ds';
import { FileArchiveIcon, FolderIcon, XIcon, ShuffleIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { FileIcon, GlobeIcon, LayoutTemplateIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { getRemoteSiteScreenshot, SiteIdentity } from '@/features/site-card';
import { SITE_FILE_UPLOAD_TYPES } from '@/features/sites/blueprint-upload';
import { useAddSite } from './context';
import { isStaticSiteUrl } from './static-site-source';
import styles from './style.module.css';

export function SetupSourceField( { disabled = false }: { disabled?: boolean } ) {
	const labelId = useId();
	const { source, clearSetupSource, browseBlueprints, onFile, onFolder, isBlueprintValid } =
		useAddSite();
	const connector = useConnector();
	const [ choosing, setChoosing ] = useState( false );
	const [ failedImage, setFailedImage ] = useState< string >();
	const fileInput = useRef< HTMLInputElement >( null );
	const blueprint = source.type === 'blueprint' ? source.blueprint : undefined;
	const backup = source.type === 'import' ? source.backup : undefined;
	const remote = source.type === 'connect' ? source.remote : undefined;
	const folder = source.type === 'folder' ? source.folder : undefined;
	const staticSite = source.type === 'static' ? source : undefined;
	const staticUrl =
		staticSite && isStaticSiteUrl( staticSite.source ) ? staticSite.source : undefined;
	const selected = blueprint
		? blueprint.slug
			? blueprint.title
			: blueprint.file.name
		: remote
		? getRemoteSiteName( remote )
		: backup?.name ?? folder?.name ?? staticSite?.name;
	const image = blueprint?.image;
	const linkHost =
		blueprint?.fromLink && typeof blueprint.source === 'string'
			? new URL( blueprint.source ).host
			: undefined;
	const description = blueprint
		? linkHost
			? /* translators: %s: the host a Blueprint was downloaded from, such as example.com */
			  sprintf( __( 'Blueprint from %s' ), linkHost )
			: blueprint.fromLink
			? __( 'Blueprint from a link' )
			: __( 'Blueprint' )
		: backup
		? backup.name.toLowerCase().endsWith( '.xml' )
			? __( 'WordPress export' )
			: __( 'Site backup' )
		: folder
		? __( 'Existing WordPress site' )
		: staticUrl
		? staticUrl
		: staticSite
		? __( 'Static site' )
		: '';
	const chooseFile = async () => {
		if ( ! connector.capabilities.nativeFolderPicker ) {
			fileInput.current?.click();
			return;
		}
		setChoosing( true );
		try {
			await onFolder();
		} catch ( error ) {
			toast.error( __( 'Couldn’t open the source' ), { description: getErrorMessage( error ) } );
		} finally {
			setChoosing( false );
		}
	};
	const actions = (
		<Button
			disabled={ disabled || choosing || ! isBlueprintValid }
			onClick={ () => void chooseFile() }
			data-site-file-upload
		>
			{ __( 'Choose…' ) }
		</Button>
	);
	return (
		<Field aria-labelledby={ labelId }>
			<FieldTitle id={ labelId } className={ styles.briefTitle }>
				{ remote ? (
					__( 'Copy from' )
				) : (
					<>
						{ __( 'Start from' ) }
						<span className={ styles.briefOptional }>{ __( '(optional)' ) }</span>
					</>
				) }
			</FieldTitle>
			<input
				ref={ fileInput }
				type="file"
				aria-label={ __( 'Choose a Blueprint or backup' ) }
				accept={ SITE_FILE_UPLOAD_TYPES.join( ',' ) }
				className={ styles.fileInput }
				disabled={ disabled }
				onChange={ ( event ) => {
					const file = event.target.files?.[ 0 ];
					if ( file ) onFile( file );
					event.target.value = '';
				} }
			/>
			<div className={ styles.sourceArea }>
				{ selected ? (
					<div className={ styles.selectedSource }>
						{ remote ? (
							<SiteIdentity
								title={ selected }
								description={ remote.url }
								thumbnailUrl={ getRemoteSiteScreenshot( remote ) }
								thumbnailAlt={ __( 'Site preview' ) }
							/>
						) : (
							<>
								{ image && image !== failedImage ? (
									<PreviewFrame className={ styles.sourceThumbnail }>
										<PreviewImage
											key={ image }
											src={ image }
											onError={ () => setFailedImage( image ) }
											alt={ __( 'Blueprint preview' ) }
											className={ styles.sourceScreenshot }
										/>
									</PreviewFrame>
								) : (
									<div className={ styles.sourceIcon } aria-hidden="true">
										{ blueprint ? (
											<LayoutTemplateIcon />
										) : staticUrl ? (
											<GlobeIcon />
										) : folder || staticSite ? (
											<FolderIcon />
										) : backup ? (
											<FileArchiveIcon />
										) : (
											<FileIcon />
										) }
									</div>
								) }
								<div className={ styles.sourceInfo }>
									<span className={ styles.selectedSourceName } title={ selected }>
										{ selected }
									</span>
									<span className={ styles.sourceDescription } title={ description }>
										{ description }
									</span>
								</div>
							</>
						) }
						{ folder ? (
							<Button
								variant="inline-text"
								size="inline"
								disabled={ disabled }
								onClick={ clearSetupSource }
							>
								{ __( 'Remove' ) }
							</Button>
						) : blueprint ? (
							<div className={ styles.sourceActions }>
								<IconButton
									icon={ <ShuffleIcon /> }
									label={ __( 'Browse Blueprints' ) }
									size="compact"
									disabled={ disabled }
									onClick={ browseBlueprints }
								/>
								<IconButton
									icon={ <XIcon /> }
									label={ __( 'Remove Blueprint' ) }
									size="compact"
									disabled={ disabled }
									onClick={ clearSetupSource }
								/>
							</div>
						) : (
							<Menu.Root>
								<Menu.Trigger
									render={ <Button variant="inline-text" size="inline" disabled={ disabled } /> }
								>
									{ __( 'Change' ) }
								</Menu.Trigger>
								<Menu.Popup side="bottom" align="end">
									<Menu.Item onClick={ browseBlueprints }>{ __( 'Browse Blueprints' ) }</Menu.Item>
									<Menu.Item onClick={ () => void chooseFile() }>
										{ connector.capabilities.nativeFolderPicker
											? __( 'Choose…' )
											: __( 'Choose file' ) }
									</Menu.Item>
									<Menu.Item onClick={ clearSetupSource }>{ __( 'Start blank' ) }</Menu.Item>
								</Menu.Popup>
							</Menu.Root>
						) }
					</div>
				) : null }
				{ ! selected && (
					<DropZone
						className={ styles.sourceDropZone }
						compact
						title={ null }
						description={ __(
							'Choose an existing WordPress folder, blueprint, backup, or export.'
						) }
					>
						{ actions }
					</DropZone>
				) }
			</div>
		</Field>
	);
}
