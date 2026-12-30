import type { Mention } from '@studio/providers';

// How the composer writes a mention of a bot, `@[Ledger](bot:ledger)`, or of a person,
// `@[Dana](user:5)`.
export const mentionPattern = /@\[([^\]\n]{1,100})\]\((bot|user):([\w.-]+)\)/g;

export const writeMention = ( type: 'bot' | 'user', id: string, name: string ) => {
	const label = name.replace( /\s+/g, ' ' ).trim() || id;
	return `@[${ label.replace( /\]/g, '］' ).slice( 0, 100 ) }](${ type }:${ id })`;
};

/** The people and bots a message mentions, in order. */
export function getMentions( text: string ): Mention[] {
	return Array.from( text.matchAll( mentionPattern ), ( [ , , type, id ] ) => ( {
		type: type === 'user' ? 'user' : 'agent',
		id,
	} ) );
}

/**
 * Turns names typed after `@`, such as `@Ledger`, into mentions, as if picked from the list. A name
 * or ID that several members have is left as typed.
 */
export function linkTypedMentions(
	text: string,
	members: { type: 'bot' | 'user'; id: string; name: string }[]
): string {
	const byName = new Map< string, Set< ( typeof members )[ number ] > >();
	for ( const member of members ) {
		for ( const name of [ member.name.replace( /\s+/g, ' ' ).trim(), member.id ] ) {
			const key = name.toLowerCase();
			if ( key ) byName.set( key, ( byName.get( key ) ?? new Set() ).add( member ) );
		}
	}
	if ( ! byName.size ) return text;
	// The longest name wins, so "@Ann Lee" isn't taken for Ann.
	const names = [ ...byName.keys() ]
		.sort( ( a, b ) => b.length - a.length )
		.map( ( name ) => name.replace( /[\\^$.*+?()[\]{}|]/g, '\\$&' ) );
	return text.replace(
		new RegExp( `(?<![\\p{L}\\p{N}_.@/-])@(${ names.join( '|' ) })(?![\\p{L}\\p{N}_-])`, 'giu' ),
		( typed, name: string ) => {
			const [ member, ...others ] = byName.get( name.toLowerCase() ) ?? [];
			return member && ! others.length
				? writeMention( member.type, member.id, member.name )
				: typed;
		}
	);
}
