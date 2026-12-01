// This file can be used in React and Node
import { localeDataLoaders } from '@studio/common/translations';

export const DEFAULT_LOCALE = 'en';

export type SupportedLocale = keyof typeof localeDataLoaders;

export const supportedLocaleNames: Record< SupportedLocale, string > = {
	ar: 'العربية',
	ckb: 'کوردیی ناوەندی',
	de: 'Deutsch',
	en: 'English',
	es: 'Español',
	fr: 'Français',
	he: 'עברית',
	hu: 'Magyar',
	id: 'Bahasa Indonesia',
	it: 'Italiano',
	ja: '日本語',
	ko: '한국어',
	nl: 'Nederlands',
	pl: 'Polski',
	'pt-br': 'Português (Brasil)',
	ru: 'Русский',
	sv: 'Svenska',
	tr: 'Türkçe',
	vi: 'Tiếng Việt',
	uk: 'Українська',
	'zh-cn': '简体中文',
	'zh-tw': '繁體中文',
};

export const supportedLocales = Object.keys( supportedLocaleNames ).filter( isSupportedLocale );

export async function getLocaleData( locale: string ) {
	const load = isSupportedLocale( locale ) ? localeDataLoaders[ locale ] : null;
	return load ? ( await load() ).default.locale_data : null;
}

export function isSupportedLocale( locale: string | undefined ): locale is SupportedLocale {
	if ( ! locale ) {
		return false;
	}
	return Object.prototype.hasOwnProperty.call( localeDataLoaders, locale );
}
