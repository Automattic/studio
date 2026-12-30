import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';

export type SiteKnowledgeAction = 'knowledgePages' | 'knowledgePage';

export function isSiteKnowledgeAction( name: string ): name is SiteKnowledgeAction {
	return name === 'knowledgePages' || name === 'knowledgePage';
}

const id = z.number().int().positive();
const node = z.object( {
	id,
	title: z.string(),
	slug: z.string(),
	get children() {
		return z.array( node );
	},
} );
const tree = z.object( { success: z.literal( true ), tree: z.array( node ) } );
const page = z.object( {
	success: z.literal( true ),
	article: z.object( {
		id,
		title: z.string(),
		content: z.string(),
		parent_id: z.number().int().nonnegative(),
		modified: z.string(),
		modified_gmt: z.string().nullish(),
		last_editor: z
			.object( {
				bot: z.object( { label: z.string().optional() } ).nullish(),
				person: z.object( { name: z.string().optional() } ).nullish(),
			} )
			.nullish(),
	} ),
} );

function flatten( nodes: z.infer< typeof node >[], parent = 0 ): SiteKnowledgePageSummary[] {
	return nodes.flatMap( ( { id, title, children } ) => [
		{ id, title, parent },
		...flatten( children, id ),
	] );
}

type SiteKnowledgePageSummary = { id: number; title: string; parent: number };
type SiteKnowledgePage = SiteKnowledgePageSummary & {
	content: string;
	modified: string;
	changedBy: string | null;
};
type SiteKnowledgeUnavailable = { unavailable: 'missing' | 'refused' };

function unavailable( output: unknown ): SiteKnowledgeUnavailable | undefined {
	const code = siteAbilityError( output );
	if (
		code &&
		[ 'outdated_agents_api', 'rest_ability_not_found', 'rest_no_route' ].includes( code )
	)
		return { unavailable: 'missing' };
	if (
		code &&
		[
			'ability_invalid_permissions',
			'rest_ability_cannot_execute',
			'rest_forbidden',
			'permission_denied',
			'wordpress_user',
		].includes( code )
	)
		return { unavailable: 'refused' };
}

export type ReadKnowledgeModified = ( id: number ) => Promise< string | null >;

export async function runSiteKnowledgeAction(
	action: SiteKnowledgeAction,
	input: Record< string, string >,
	runAbility: RunAbility,
	readModified?: ReadKnowledgeModified
): Promise< SiteKnowledgePageSummary[] | SiteKnowledgePage | SiteKnowledgeUnavailable > {
	if ( action === 'knowledgePages' ) {
		const output = await runAbility( 'intelligence/wiki-tree', {} );
		const failure = unavailable( output );
		if ( failure ) return failure;
		const parsed = tree.safeParse( output );
		if ( parsed.success ) return flatten( parsed.data.tree );
	} else {
		const slug = z
			.string()
			.regex( /^[1-9]\d*$/ )
			.parse( input.page );
		const output = await runAbility( 'intelligence/wiki-read', { slug } );
		const failure = unavailable( output );
		if ( failure ) return failure;
		const article = page.safeParse( output ).data?.article;
		if ( article && String( article.id ) === slug ) {
			// The ability's `modified` is site-local with no zone. Use the original UTC time.
			const gmt = article.modified_gmt ?? ( await readModified?.( article.id ) );
			const time = gmt && z.iso.datetime().safeParse( `${ gmt.replace( ' ', 'T' ) }Z` );
			return {
				id: article.id,
				title: article.title,
				parent: article.parent_id,
				content: article.content,
				modified: time && time.success ? time.data : '',
				changedBy: article.last_editor?.bot?.label || article.last_editor?.person?.name || null,
			};
		}
	}
	throw new RemoteSiteError(
		action === 'knowledgePages' ? __( 'Couldn’t load pages.' ) : __( 'Couldn’t open the page.' ),
		'site_knowledge'
	);
}
