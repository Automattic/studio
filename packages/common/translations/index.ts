type LocaleData = {
	messages: Record< string, string[] | { domain: string; 'plural-forms': string; lang: string } >;
};
type SupportedLocale =
	| 'ar'
	| 'ckb'
	| 'de'
	| 'en'
	| 'es'
	| 'fr'
	| 'he'
	| 'hu'
	| 'id'
	| 'it'
	| 'ja'
	| 'ko'
	| 'nl'
	| 'pl'
	| 'pt-br'
	| 'ru'
	| 'sv'
	| 'tr'
	| 'uk'
	| 'vi'
	| 'zh-cn'
	| 'zh-tw';

type LocaleModule = { default: { locale_data: LocaleData } };

// Each locale is its own chunk, so a process parses only the language it shows.
export const localeDataLoaders: Record<
	SupportedLocale,
	( () => Promise< LocaleModule > ) | null
> = {
	ar: () => import( '@studio/common/translations/studio-ar.jed.json' ),
	ckb: () => import( '@studio/common/translations/studio-ckb.jed.json' ),
	de: () => import( '@studio/common/translations/studio-de.jed.json' ),
	en: null,
	es: () => import( '@studio/common/translations/studio-es.jed.json' ),
	fr: () => import( '@studio/common/translations/studio-fr.jed.json' ),
	he: () => import( '@studio/common/translations/studio-he.jed.json' ),
	hu: () => import( '@studio/common/translations/studio-hu.jed.json' ),
	id: () => import( '@studio/common/translations/studio-id.jed.json' ),
	it: () => import( '@studio/common/translations/studio-it.jed.json' ),
	ja: () => import( '@studio/common/translations/studio-ja.jed.json' ),
	ko: () => import( '@studio/common/translations/studio-ko.jed.json' ),
	nl: () => import( '@studio/common/translations/studio-nl.jed.json' ),
	pl: () => import( '@studio/common/translations/studio-pl.jed.json' ),
	'pt-br': () => import( '@studio/common/translations/studio-pt-br.jed.json' ),
	ru: () => import( '@studio/common/translations/studio-ru.jed.json' ),
	sv: () => import( '@studio/common/translations/studio-sv.jed.json' ),
	tr: () => import( '@studio/common/translations/studio-tr.jed.json' ),
	uk: () => import( '@studio/common/translations/studio-uk.jed.json' ),
	vi: () => import( '@studio/common/translations/studio-vi.jed.json' ),
	'zh-cn': () => import( '@studio/common/translations/studio-zh-cn.jed.json' ),
	'zh-tw': () => import( '@studio/common/translations/studio-zh-tw.jed.json' ),
};
