import { validateBlueprint } from '@studio/blueprints';
import { getErrorMessage, stripIpcErrorPrefix } from '@studio/common/lib/error-formatting';
import { __ } from '@wordpress/i18n';
import { createSelectedBlueprint } from '@/features/sites/blueprint-selection';
import type { Connector } from '@/data/core';
import type { SelectedBlueprint } from '@/features/sites/blueprint-selection';

export class MissingBlueprintError extends Error {}

export function isBlueprintFile( file: File ): boolean {
	return (
		/\.(zip|json)$/i.test( file.name ) ||
		file.type === 'application/zip' ||
		file.type === 'application/json'
	);
}

export async function loadBlueprintFile(
	file: File,
	connector: Connector
): Promise< SelectedBlueprint > {
	const lowerName = file.name.toLowerCase();
	const isJson = file.type === 'application/json' || lowerName.endsWith( '.json' );
	const isZip = file.type === 'application/zip' || lowerName.endsWith( '.zip' );

	if ( isJson ) {
		const contents = await file.text().catch( () => {
			throw new Error( __( 'Couldn’t read the Blueprint file' ) );
		} );
		let parsed: unknown;
		try {
			parsed = JSON.parse( contents );
		} catch {
			throw new Error( __( 'Blueprint contains invalid JSON' ) );
		}
		return createSelectedBlueprint( validateBlueprint( parsed ), file );
	}

	if ( ! isZip ) {
		throw new Error( __( 'Choose a Blueprint, WordPress backup, or XML export' ) );
	}

	const blueprint = await connector.readBlueprint( file ).catch( ( error: unknown ) => {
		const message = stripIpcErrorPrefix( getErrorMessage( error ) ?? '' );
		if ( message.includes( 'No blueprint.json found in the ZIP.' ) ) {
			throw new MissingBlueprintError( message );
		}
		throw new Error( message || __( 'Couldn’t read the Blueprint ZIP' ) );
	} );
	return createSelectedBlueprint( blueprint, file, file );
}
