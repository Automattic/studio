import type { HostSite } from '@studio/agent/core/host';

/** Session-wide deduplication; the registry compares each source to its first snapshot. */
export class OpenProblems {
	private readonly raised = new Map< string, Set< string > >();

	raise( site: HostSite, source: string, key: string, problem: string ): string | undefined {
		const scope = JSON.stringify( [ site.path, source ] );
		let keys = this.raised.get( scope );
		if ( ! keys ) {
			keys = new Set();
			this.raised.set( scope, keys );
		}
		if ( ! keys.has( key ) ) {
			keys.add( key );
			return problem;
		}
	}
}

export function describeTurnEndProblems( problems: string[] ): string {
	return [
		"WordPress Studio checked the sites this turn changed. Each item is how WordPress treats the site as it is now. The turn is done when each is resolved, or, for one that needs the user's choice, when the user is asked:",
		...problems.map( ( problem ) => `- ${ problem }` ),
	].join( '\n' );
}
