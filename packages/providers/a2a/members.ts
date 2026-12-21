import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { requestHeaders, type EndpointOptions } from './request';
import type { SiteConversationMembers, SiteResponsePolicy } from '../types';

export type MemberAbility = 'agents/list-members' | 'agents/update-member';
export type MemberRequest = (
	ability: MemberAbility,
	input: Record< string, unknown >
) => Promise< { status: number; body: unknown } >;
const siteResponsePolicy = z.enum( [ 'always', 'mentioned', 'never', 'judge' ] );
const policy = z.union( [ siteResponsePolicy, z.literal( 'mention' ) ] );
const members = z.object( {
	members: z.array(
		z.object( {
			member: z.string(),
			policy: z
				.union( [
					policy,
					z.object( { respond: policy.optional(), continue: z.string().optional() } ),
				] )
				.optional()
				.catch( undefined ),
		} )
	),
	writable: z.boolean().optional(),
} );

export function memberAbilityPath( ability: MemberAbility, input: Record< string, unknown > ) {
	const path = `/wp-abilities/v1/abilities/${ ability }/run`;
	if ( ability !== 'agents/list-members' ) return path;
	const scope = input.scope as { type: string; id: string };
	return `${ path }?${ new URLSearchParams( {
		'input[scope][type]': scope.type,
		'input[scope][id]': scope.id,
	} ) }`;
}

export function restMemberRequest( endpoint: EndpointOptions ): MemberRequest {
	return async ( ability, input ) => {
		const [ path, query ] = memberAbilityPath( ability, input ).split( '?' );
		const url = new URL( endpoint.endpoint );
		if ( url.searchParams.has( 'rest_route' ) ) {
			url.searchParams.set( 'rest_route', path );
		} else {
			const root = /\/agents-api\/v1\/.*$/;
			if ( ! root.test( url.pathname ) ) {
				throw new Error( __( 'The site does not advertise a WordPress REST endpoint.' ) );
			}
			url.pathname = url.pathname.replace( root, path );
			url.search = '';
		}
		for ( const [ key, value ] of new URLSearchParams( query ) ) url.searchParams.set( key, value );
		const send = ( auth: HeadersInit | undefined ) => {
			const headers = requestHeaders( auth, 'application/json' );
			const read = ability === 'agents/list-members';
			if ( ! read ) headers.set( 'Content-Type', 'application/json' );
			return fetch( url, {
				headers,
				redirect: endpoint.redirect,
				method: read ? 'GET' : 'POST',
				body: read ? undefined : JSON.stringify( { input } ),
			} );
		};
		let response = await send( endpoint.headers );
		if ( response.status === 401 && endpoint.refreshHeaders ) {
			await response.body?.cancel();
			response = await send( await endpoint.refreshHeaders() );
		}
		return { status: response.status, body: await response.json().catch( () => undefined ) };
	};
}

export async function listMembers(
	request: MemberRequest,
	contextId: string
): Promise< SiteConversationMembers > {
	const { status, body } = await request( 'agents/list-members', {
		scope: { type: 'session', id: contextId },
	} );
	const result = members.safeParse( body );
	if ( status !== 200 || ! result.success )
		throw new Error( __( 'The chat members could not load.' ) );
	return {
		writable: result.data.writable ?? true,
		members: result.data.members.map( ( { member, policy } ) => {
			const respond =
				typeof policy === 'object'
					? policy.continue === 'judge'
						? 'judge'
						: policy.respond
					: policy;
			return { member, policy: respond === 'mention' ? 'mentioned' : respond };
		} ),
	};
}

// A successful update is the only capability signal on older Agents API versions.
export async function updateMember(
	request: MemberRequest,
	contextId: string,
	member: string,
	policy: SiteResponsePolicy
): Promise< boolean > {
	const { status, body } = await request( 'agents/update-member', {
		scope: { type: 'session', id: contextId },
		member,
		operation: 'set',
		policy:
			policy === 'judge'
				? { continue: 'judge', respond: 'always' }
				: {
						respond: policy === 'mentioned' ? 'mention' : policy,
						start: policy === 'always' ? 'message' : 'mention',
						continue: 'eligible',
				  },
	} );
	const response = z
		.object( {
			code: z.string().optional(),
			error: z.string().optional(),
			success: z.boolean().optional(),
		} )
		.safeParse( body );
	const code = response.data?.code ?? response.data?.error;
	if (
		code === 'agents_member_store_disabled' ||
		code === 'rest_no_route' ||
		status === 401 ||
		status === 403
	)
		return false;
	if ( status === 200 && response.data?.success ) return true;
	throw new Error( __( 'The response policy could not be updated.' ) );
}
