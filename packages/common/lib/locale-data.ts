// Bundles every translation catalog. The CLI loads one catalog with `getLocaleDataAsync` instead.
import { localeDataDictionary } from '@studio/common/translations';
import { isSupportedLocale } from './locale';

export function getLocaleData( locale: string ) {
	if ( isSupportedLocale( locale ) ) {
		return localeDataDictionary[ locale ];
	}
	return null;
}
