// Loads one translation catalog on demand, so the CLI does not bundle every catalog up front.
import { DEFAULT_LOCALE, isSupportedLocale, type SupportedLocale } from './locale';
import type { localeDataDictionary } from '@studio/common/translations';

export async function getLocaleDataAsync(
	locale: string
): Promise< ( typeof localeDataDictionary )[ SupportedLocale ] > {
	if ( locale === DEFAULT_LOCALE || ! isSupportedLocale( locale ) ) {
		return null;
	}
	const { locale_data } = await import( `../translations/studio-${ locale }.jed.json` );
	return locale_data;
}
