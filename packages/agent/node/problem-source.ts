import type { SiteChangeSource } from './site-changes';

/** A read-only check whose snapshot is the problems found in files or SQLite. */
export function problemSource(
	name: string,
	readProblems: ( sitePath: string ) => Promise< string[] >
): SiteChangeSource {
	return {
		name,
		async read( sitePath ) {
			return Object.fromEntries(
				( await readProblems( sitePath ) ).map( ( text ) => [ text, text ] )
			);
		},
		async check( _site, before, after ) {
			return {
				reports: Object.entries( after )
					.filter( ( [ key ] ) => ! Object.prototype.hasOwnProperty.call( before, key ) )
					.map( ( [ key, problem ] ) => ( { key, problem, atTurnEnd: true } ) ),
			};
		},
	};
}
