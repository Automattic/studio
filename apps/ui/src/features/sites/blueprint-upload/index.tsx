import { ACCEPTED_ADD_SITE_FILE_TYPES } from '@studio/common/constants';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { Button, DropZone } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { toast } from '@/data/app-messages';
import styles from './style.module.css';

export const SITE_FILE_UPLOAD_TYPES = [ '.json', ...ACCEPTED_ADD_SITE_FILE_TYPES ];

interface SiteFileUploadProps {
	disabled?: boolean;
	onFile: ( file: File ) => void;
	onChooseSource?: () => Promise< void >;
	// Folders of static HTML can be chosen too.
	staticSites?: boolean;
}

export function SiteFileUpload( {
	disabled = false,
	onFile,
	onChooseSource,
	staticSites = false,
}: SiteFileUploadProps ) {
	const fileInputRef = useRef< HTMLInputElement | null >( null );
	const [ choosing, setChoosing ] = useState( false );
	const chooseSource = async () => {
		if ( ! onChooseSource ) {
			fileInputRef.current?.click();
			return;
		}
		setChoosing( true );
		try {
			await onChooseSource();
		} catch ( error ) {
			toast.error( __( 'Couldn’t open the source' ), { description: getErrorMessage( error ) } );
		} finally {
			setChoosing( false );
		}
	};
	return (
		<div className={ styles.panel }>
			<input
				ref={ fileInputRef }
				type="file"
				accept={ SITE_FILE_UPLOAD_TYPES.join( ',' ) }
				onChange={ ( event ) => {
					const file = event.target.files?.[ 0 ];
					if ( file ) void onFile( file );
					event.target.value = '';
				} }
				className={ styles.fileInput }
				disabled={ disabled }
			/>
			<DropZone
				className={ styles.zone }
				title={
					onChooseSource ? __( 'Drop your file or folder here' ) : __( 'Drop your file here' )
				}
				description={
					onChooseSource
						? staticSites
							? __(
									'Blueprints, backups, WordPress exports, existing WordPress sites, and static HTML sites'
							  )
							: __( 'Blueprints, backups, WordPress exports, and existing WordPress sites' )
						: __( 'Blueprints, backups, and WordPress exports' )
				}
			>
				<Button
					className={ styles.choose }
					disabled={ disabled || choosing }
					data-site-file-upload
					onClick={ () => void chooseSource() }
				>
					{ onChooseSource ? __( 'Choose file or folder' ) : __( 'Choose file' ) }
				</Button>
				<p className={ styles.fileTypes }>
					{ sprintf(
						// translators: %s is a comma-separated list of supported file extensions.
						__( 'Supported files: %s.' ),
						SITE_FILE_UPLOAD_TYPES.join( ', ' )
					) }
				</p>
			</DropZone>
		</div>
	);
}
