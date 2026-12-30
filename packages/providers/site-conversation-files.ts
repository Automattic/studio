import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import type { SiteConversationFile } from './types';

export const SITE_CHAT_MAX_FILES = 8;
export const SITE_CHAT_MAX_FILE_BYTES = 8 * 1024 * 1024;

export function isSiteFileUrl( value: string ): boolean {
	try {
		const url = new URL( value );
		return (
			( url.protocol === 'http:' || url.protocol === 'https:' ) && ! url.username && ! url.password
		);
	} catch {
		return false;
	}
}

export const siteFileSchema = z.object( {
	url: z.string().refine( isSiteFileUrl ),
	filename: z.string(),
	mediaType: z.string(),
} );

const wireFile = z.object( {
	url: z.string().optional(),
	uri: z.string().optional(),
	filename: z.string().nullish(),
	name: z.string().nullish(),
	mediaType: z.string().nullish(),
	mimeType: z.string().nullish(),
	mime_type: z.string().nullish(),
	mime: z.string().nullish(),
} );

// Canonical chat attachments and A2A 0.3 and 1.0 all use the same URL references.
export function readSiteFiles( values: unknown[] ): SiteConversationFile[] | undefined {
	const files = values.flatMap( ( value ) => {
		const part = z.object( { file: z.unknown() } ).safeParse( value );
		const file = wireFile.safeParse( part.success ? part.data.file : value ).data;
		const url = file?.url ?? file?.uri;
		return file && url && isSiteFileUrl( url )
			? [
					{
						url,
						filename:
							file.filename ||
							file.name ||
							new URL( url ).pathname.split( '/' ).pop() ||
							__( 'File' ),
						mediaType:
							file.mediaType ||
							file.mimeType ||
							file.mime_type ||
							file.mime ||
							'application/octet-stream',
					},
			  ]
			: [];
	} );
	return files.length ? files : undefined;
}
