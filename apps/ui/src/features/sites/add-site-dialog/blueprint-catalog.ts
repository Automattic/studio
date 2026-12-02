import type { LibraryBlueprint } from '@studio/blueprints';

// Only some Blueprints have a hosted demo. Keyed by registry slug.
const DEMO_URLS: Record< string, string > = {
	'university-website-2': 'https://kentwooddemo.wordpress.com/',
	'skincare-blog-2': 'https://goodskindemo.wordpress.com/',
	'photography-portfolio': 'https://grammerthemedemo.wordpress.com/',
	'personal-resume-2': 'https://readymadedemo.wordpress.com/',
	substrata: 'https://substratademo.wordpress.com/',
	'non-profit-organization-2': 'https://koinoniathemedemo.wordpress.com/',
	'gaming-news-2': 'https://spieldemo.wordpress.com/',
};

export function getUseCases( blueprints: Pick< LibraryBlueprint, 'categories' >[] ) {
	const entries = blueprints.flatMap( ( blueprint ) => blueprint.categories ?? [] );
	const categories = new Map( entries.map( ( category ) => [ category.slug, category ] ) );
	return Array.from( categories.values() ).sort( ( a, b ) =>
		a.name.localeCompare( b.name, undefined, { sensitivity: 'base' } )
	);
}

export function getBlueprintPreviewUrl(
	blueprint: Pick< LibraryBlueprint, 'slug' | 'playgroundUrl' >
): string {
	return DEMO_URLS[ blueprint.slug ] ?? blueprint.playgroundUrl;
}
