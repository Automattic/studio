import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';

const inputSchema = z.object( {
	name: z.string().trim().min( 1 ),
	job: z.string().trim().min( 1 ),
} );
const accessSchema = z.object( { users: z.array( z.unknown() ) } );
const createdSchema = z.object( { agent_id: z.int().positive() } );
const writtenSchema = z.object( { success: z.literal( true ) } );

// Like studio_save_bot: keep the Latin part of the title, at most 40 characters.
function botSlug( name: string ): string {
	return (
		name
			.replace( /<[^>]*>/g, '' )
			.replace(
				/[ÆæŒœßØøŁłĐđÐðÞþ]/g,
				( letter ) =>
					( {
						æ: 'ae',
						œ: 'oe',
						ß: 's',
						ø: 'o',
						ł: 'l',
						đ: 'd',
						ð: 'd',
						þ: 'th',
					} )[ letter.toLowerCase() ] ?? letter
			)
			.normalize( 'NFD' )
			.replace( /\p{M}/gu, '' )
			.toLowerCase()
			.replace( /%[0-9a-f]{2}/g, '' )
			.replace( /&[^;\s]+;/g, '' )
			.replace( /[.\s–—]+/g, '-' )
			.replace( /[^a-z0-9_-]/g, '' )
			.replace( /-+/g, '-' )
			.replace( /^-+|-+$/g, '' )
			.slice( 0, 40 )
			.replace( /-+$/, '' ) || 'bot'
	);
}

function failureMessage( code: string | undefined ): string {
	switch ( code ) {
		case 'ability_invalid_permissions':
		case 'agents_access_forbidden':
		case 'permission_denied':
		case 'rest_ability_cannot_execute':
		case 'rest_forbidden':
			return __( 'Your WordPress account can’t do this on the site.' );
		case 'outdated_agents_api':
		case 'rest_ability_not_found':
		case 'rest_no_route':
			return __( 'The site needs Data Machine to add a bot.' );
		case 'wordpress_user':
			return __( 'Enter an existing WordPress user in the site’s connection settings.' );
		default:
			return __( 'The site didn’t complete the request.' );
	}
}

function failure( output?: unknown, cause?: unknown ) {
	return new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_bot_create', {
		cause,
	} );
}

export async function createSiteBot( input: Record< string, string >, runAbility: RunAbility ) {
	const values = inputSchema.safeParse( input );
	if ( ! values.success ) throw failure();
	const { name, job } = values.data;
	const run: RunAbility = async ( ability, args ) => {
		try {
			return await runAbility( ability, args );
		} catch ( error ) {
			if ( error instanceof RemoteSiteError ) throw error;
			throw failure( undefined, error );
		}
	};
	// Bot operators can read individual grants; only site admins can read the wildcard grants.
	const access = await run( 'agents/list-agent-users', { agent: '*' } );
	if ( siteAbilityError( access ) || ! accessSchema.safeParse( access ).success )
		throw failure( access );

	const base = botSlug( name );
	for ( let attempt = 1; attempt <= 5; attempt++ ) {
		const output = await run( 'datamachine/create-agent', {
			agent_slug: attempt === 1 ? base : `${ base }-${ attempt }`,
			agent_name: name,
		} );
		const code = siteAbilityError( output );
		if ( code === 'agent_slug_conflict' && attempt < 5 ) continue;
		const created = createdSchema.safeParse( output );
		if ( code || ! created.success ) throw failure( output );
		const { agent_id } = created.data;
		try {
			for ( const [ section, content ] of [
				[ 'Identity', `You are **${ name }**.` ],
				[ 'Job', job ],
			] ) {
				const written = await run( 'datamachine/update-agent-memory', {
					agent_id,
					file: 'SOUL.md',
					mode: 'set',
					section,
					content,
				} );
				if ( siteAbilityError( written ) || ! writtenSchema.safeParse( written ).success )
					throw failure( written );
			}
		} catch ( error ) {
			await run( 'datamachine/delete-agent', { agent_id, delete_files: true } ).catch(
				() => undefined
			);
			throw error;
		}
		return { success: true } as const;
	}
	throw failure();
}
