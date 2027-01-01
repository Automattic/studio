import { readAuthToken } from '@studio/common/lib/auth-token';
import { isAutomatticianAccount, isAutomatticianEmail } from '@studio/common/lib/automattician';
import { readConfigSync } from '@studio/common/lib/config/store';
import {
	EXPERIMENTAL_FEATURES,
	EXPERIMENTAL_FEATURE_IDS,
	type ExperimentalFeatureId,
} from '@studio/common/lib/experimental-features-list';

/**
 * Whether an experimental feature is on: the choice made in Settings, or its environment variable
 * when there is none. Read synchronously because yargs builds commands' options synchronously.
 */
export function isExperimentalFeatureEnabled( id: ExperimentalFeatureId ): boolean {
	return (
		runsOnThisComputer( id ) &&
		( readConfigSync().preferences.experimentalFeatures?.[ id ] ??
			! [ undefined, '', '0', 'false' ].includes(
				process.env[ EXPERIMENTAL_FEATURES[ id ].envVar ]
			) )
	);
}

function runsOnThisComputer( id: ExperimentalFeatureId ): boolean {
	const { platforms } = EXPERIMENTAL_FEATURES[ id ];
	return ! platforms || platforms.includes( `${ process.platform }-${ process.arch }` );
}

let accountCheck: { token: string; automattician: boolean } | undefined;

// Never waits for WordPress.com, so preferences load right away: an Automattician signed in with a
// personal address reads as false until the first check answers.
async function isAutomattician(): Promise< boolean > {
	const token = await readAuthToken();
	if ( ! token || isAutomatticianEmail( token.email ) ) {
		return !! token;
	}
	if ( accountCheck?.token !== token.accessToken ) {
		const check = { token: token.accessToken, automattician: false };
		accountCheck = check;
		void isAutomatticianAccount( token.accessToken ).then( ( automattician ) => {
			check.automattician = automattician;
		} );
	}
	return accountCheck.automattician;
}

/**
 * The features Settings offers, and whether each is on. An internal one is left out for people
 * outside Automattic, unless it is on, so they can turn it off. One that can't run on this computer
 * is always left out.
 */
export async function readExperimentalFeatures(): Promise<
	Partial< Record< ExperimentalFeatureId, boolean > >
> {
	const automattician = await isAutomattician();
	return Object.fromEntries(
		EXPERIMENTAL_FEATURE_IDS.map(
			( id ) => [ id, isExperimentalFeatureEnabled( id ) ] as const
		).filter(
			( [ id, enabled ] ) =>
				runsOnThisComputer( id ) &&
				( enabled || automattician || ! EXPERIMENTAL_FEATURES[ id ].internal )
		)
	);
}
