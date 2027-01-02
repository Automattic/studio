import { readConfig } from '@studio/common/lib/config/store';
import { DEFAULT_ADMIN_USERNAME } from '@studio/common/lib/passwords';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { captureWpCli } from './site-identity';
import { getSiteUrl } from './site-url';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

type LocalAction = 'readBotChatStatus' | 'requestChatWait';
type RunAbility = ( name: string, input: object ) => Promise< unknown >;

function isLocalBotChatAction( action: string ): action is LocalAction {
	return action === 'readBotChatStatus' || action === 'requestChatWait';
}

export async function runLocalBotChatAction(
	execute: ExecuteCliCommand,
	action: string,
	{ site: siteId, ...input }: Record< string, string >,
	runAction: (
		action: LocalAction,
		input: Record< string, string >,
		run: RunAbility
	) => Promise< unknown >,
	runAbility: (
		name: string,
		input: object,
		run: ( php: string ) => Promise< unknown >
	) => Promise< unknown >
) {
	if ( ! isLocalBotChatAction( action ) ) throw new Error( 'Unknown local bot chat action.' );
	const site = ( await readConfig() ).sites.find( ( { id } ) => id === siteId );
	if ( ! site ) return null;
	const user = Buffer.from( site.adminUsername ?? DEFAULT_ADMIN_USERNAME ).toString( 'base64' );
	return runAction( action, input, ( ability, values ) =>
		runAbility( ability, values, async ( php ) =>
			parseJsonFromPhpOutput(
				await captureWpCli( execute, site.path, [
					`--url=${ getSiteUrl( site ) }`,
					'eval',
					`putenv( 'STUDIO_WP_USER=' . base64_decode( '${ user }' ) );\n${ php }`,
				] )
			)
		)
	);
}
