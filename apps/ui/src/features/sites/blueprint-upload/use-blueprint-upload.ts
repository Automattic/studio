import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { loadBlueprintFile } from './load-blueprint-file';
import type { SelectedBlueprint } from '@/features/sites/blueprint-selection';

export function useBlueprintUpload( {
	enabled,
	onSelect,
	onValidityChange,
	onBackup,
}: {
	enabled: boolean;
	onSelect: ( blueprint: SelectedBlueprint ) => void;
	onValidityChange: ( valid: boolean ) => void;
	onBackup?: ( file: File ) => void;
} ) {
	const connector = useConnector();
	const [ isLoading, setIsLoading ] = useState( false );
	const requestRef = useRef( 0 );

	const cancel = useCallback( () => {
		requestRef.current += 1;
		setIsLoading( false );
		onValidityChange( true );
	}, [ onValidityChange ] );

	useEffect( () => {
		if ( ! enabled ) cancel();
	}, [ enabled, cancel ] );
	useEffect(
		() => () => {
			requestRef.current += 1;
		},
		[]
	);

	const handleFile = useCallback(
		async ( file: File, detectBackup = false ) => {
			if ( ! enabled ) return;
			const request = ++requestRef.current;
			setIsLoading( true );
			onValidityChange( false );
			// The browser uploads the whole ZIP before inspection. Allow a minute per GiB,
			// capped at the local HTTP server's five-minute request timeout.
			const timeoutMinutes = Math.min( 5, Math.max( 1, file.size / 1024 ** 3 ) );
			const timeout = setTimeout( () => {
				if ( request !== requestRef.current ) return;
				requestRef.current += 1;
				toast.error( __( 'Blueprint took too long to load' ) );
				setIsLoading( false );
				onValidityChange( true );
			}, timeoutMinutes * 60_000 );
			try {
				const blueprint = await loadBlueprintFile( file, connector );
				if ( request !== requestRef.current ) {
					return;
				}
				if ( blueprint ) {
					onSelect( blueprint );
				} else if ( detectBackup && onBackup ) {
					onBackup( file );
				} else {
					toast.error( __( 'Couldn’t load the Blueprint' ) );
				}
				onValidityChange( true );
			} catch ( loadError ) {
				if ( request === requestRef.current ) {
					toast.error(
						loadError instanceof Error && loadError.message
							? loadError.message
							: __( 'Couldn’t load the Blueprint' )
					);
					onValidityChange( true );
				}
			} finally {
				clearTimeout( timeout );
				if ( request === requestRef.current ) setIsLoading( false );
			}
		},
		[ connector, enabled, onSelect, onValidityChange, onBackup ]
	);

	return { handleFile, isLoading, cancel };
}
