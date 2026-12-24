import { decodeHTMLStrict } from 'entities';

// Sites created from older Blueprints can have an HTML-escaped name in their config.
export function getSiteDisplayName( name: string ): string {
	return decodeHTMLStrict( name );
}
