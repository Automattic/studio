import { app, systemPreferences } from 'electron';
import { match } from '@formatjs/intl-localematcher';
import { readConfig } from '@studio/common/lib/config/store';
import {
	DEFAULT_LOCALE,
	isSupportedLocale,
	SupportedLocale,
	supportedLocales,
} from '@studio/common/lib/locale';
import { getLocaleDataAsync } from '@studio/common/lib/locale-data-async';
import { defaultI18n } from '@wordpress/i18n';

export function getSupportedLocale() {
	// `app.getLocale` returns the current application locale, acquired using
	// Chromium's `l10n_util` library. This value is utilized to determine
	// the best fit for supported locales.
	try {
		const matched = match( [ app.getLocale() ], supportedLocales, DEFAULT_LOCALE );
		// `match` canonicalizes BCP-47 casing (e.g. `zh-cn` -> `zh-CN`), but our
		// supported-locale keys are lowercase
		return matched.toLowerCase() as SupportedLocale;
	} catch {
		// `match` throws a RangeError when the system reports an empty or malformed locale.
		return DEFAULT_LOCALE;
	}
}

export async function getSavedLocale(): Promise< SupportedLocale | undefined > {
	try {
		const { locale } = ( await readConfig() ).preferences;
		return isSupportedLocale( locale ) ? locale : undefined;
	} catch ( error ) {
		return undefined;
	}
}

export async function getUserLocaleWithFallback() {
	return ( await getSavedLocale() ) ?? getSupportedLocale();
}

// macOS translates the items it adds to the app menus itself (e.g. window tiling in the Window
// menu), in the app's AppleLanguages rather than Studio's locale. It reads it at launch, so a
// change applies from the next start.
export function setMacAppLanguage( locale: string ) {
	if ( process.platform === 'darwin' && isSupportedLocale( locale ) ) {
		systemPreferences.setUserDefault(
			'AppleLanguages',
			'array',
			Intl.getCanonicalLocales( locale )
		);
	}
}

export async function loadLocaleData( locale: string ) {
	defaultI18n.resetLocaleData( ( await getLocaleDataAsync( locale ) )?.messages );
}
