import { GROUPS, getGroupLabel } from '@/features/commands/studio-commands';
import type { GroupId, PaletteCommand } from '@/features/commands/studio-commands';
import type { CommandGroup } from '@studio/ds';

const scopeOrder = { site: 0, chat: 1, app: 2 };

const byGroupAndScope = ( a: PaletteCommand, b: PaletteCommand ) =>
	GROUPS.indexOf( a.group ) - GROUPS.indexOf( b.group ) ||
	scopeOrder[ a.scope ?? 'app' ] - scopeOrder[ b.scope ?? 'app' ];

const byPriority = ( a: PaletteCommand, b: PaletteCommand ) =>
	( a.priority ?? 0 ) - ( b.priority ?? 0 );

const normalize = ( value: string ) => value.trim().toLocaleLowerCase().replace( /\s+/g, ' ' );

// Commands whose label or an alias contains every typed word rank above those
// matching only through keywords within the same group.
export function matchCommands( commands: PaletteCommand[], query: string ) {
	const words = normalize( query ).split( ' ' ).filter( Boolean );
	if ( ! words.length ) {
		return commands
			.filter( ( command ) => ! command.searchOnly )
			.sort( ( a, b ) => byGroupAndScope( a, b ) || byPriority( a, b ) );
	}
	const scored = commands
		.filter( ( command ) => ! command.browseOnly )
		.map( ( command ) => {
			const names = [ command.label, ...( command.aliases ?? [] ) ].map( normalize );
			const terms = [ ...names, ...( command.keywords ?? [] ).map( normalize ) ];
			const score = names.includes( words.join( ' ' ) )
				? 3
				: names.some( ( name ) => words.every( ( word ) => name.includes( word ) ) )
				? 2
				: words.every( ( word ) => terms.some( ( term ) => term.includes( word ) ) )
				? 1
				: 0;
			return { command, score };
		} )
		.filter( ( match ) => match.score > 0 );
	return scored
		.sort(
			( a, b ) =>
				byGroupAndScope( a.command, b.command ) ||
				b.score - a.score ||
				byPriority( a.command, b.command )
		)
		.map( ( match ) => match.command );
}

// Message-only chat matches can arrive after the local results.
export function groupCommands( commands: PaletteCommand[] ): CommandGroup[] {
	const byGroup = new Map< GroupId, CommandGroup >();
	for ( const command of commands ) {
		const item = {
			value: command.id,
			label: command.label,
			excerpt: command.excerpt,
			description: command.description,
			icon: command.icon,
		};
		let group = byGroup.get( command.group );
		if ( ! group ) {
			const label = getGroupLabel( command.group );
			group = { label, heading: label, items: [] };
			byGroup.set( command.group, group );
		}
		group.items.push( item );
	}
	const quick = byGroup.get( 'quick' );
	if ( quick && byGroup.size === 1 ) delete quick.heading;
	return GROUPS.flatMap( ( id ) => byGroup.get( id ) ?? [] );
}
