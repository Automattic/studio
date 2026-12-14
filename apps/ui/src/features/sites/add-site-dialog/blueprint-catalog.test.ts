import { describe, expect, it } from 'vitest';
import { compareBlueprintOrder, getUseCases } from './blueprint-catalog';

describe( 'Blueprint categories', () => {
	it( 'sorts categories alphabetically by label while preserving their slugs', () => {
		const blog = { slug: 'blog-studio', name: 'Blog' };
		const portfolio = { slug: 'portfolio', name: 'Portfolio' };
		expect(
			getUseCases( [
				{ categories: [ portfolio, blog ] },
				{ categories: [ portfolio, { slug: 'a-recipes', name: 'recipes' } ] },
			] )
		).toEqual( [ blog, portfolio, { slug: 'a-recipes', name: 'recipes' } ] );
	} );
} );

it( 'features the curated Blueprints first and keeps the rest in library order', () => {
	const blueprints = [
		'quennell',
		'store',
		'brute',
		'lather',
		'wedding-rsvp',
		'portfolio',
		'open-channel',
		'gaming-news-2',
		'substrata',
		'ipsum',
	].map( ( slug ) => ( { slug } ) );
	expect( blueprints.sort( compareBlueprintOrder ).map( ( blueprint ) => blueprint.slug ) ).toEqual(
		[
			'ipsum',
			'lather',
			'brute',
			'quennell',
			'substrata',
			'open-channel',
			'wedding-rsvp',
			'gaming-news-2',
			'store',
			'portfolio',
		]
	);
} );
