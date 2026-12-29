import { ChevronRightIcon, HashIcon } from '@studio/ds/icons';
import { Link, useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector, type AiSessionSummary, type SiteDetails } from '@/data/core';
import { useWorkspaceSites } from '@/data/queries/use-live-sites';
import {
	defaultChannelName,
	hasDefaultChannel,
	isDefaultChannelChat,
	useOpenOrganizationChat,
	useOrganizationChannels,
} from '@/data/queries/use-organization-channels';
import { useSessions } from '@/data/queries/use-sessions';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import styles from '../site-conversation/style.module.css';

export function ChannelBreadcrumb( {
	session,
	site,
}: {
	session?: AiSessionSummary;
	site?: SiteDetails;
} ) {
	const { data: preferences } = useUserPreferences();
	const connector = useConnector();
	const sites = useWorkspaceSites();
	const { data: sessions } = useSessions();
	const channelId = session?.channelId;
	const general =
		!! session && ! channelId && connector.capabilities.localMachine && hasDefaultChannel( site );
	const { data: channels } = useOrganizationChannels(
		!! preferences?.multiplayer && ( !! channelId || ( general && ! site ) )
	);
	const navigate = useNavigate();
	const openMain = useOpenOrganizationChat();
	const name = general
		? defaultChannelName( site ? undefined : channels )
		: channels?.find( ( channel ) => channel.id === channelId )?.name;
	if ( ! preferences?.multiplayer || ! session || ! name ) return null;
	const main = sessions?.find(
		( chat ) =>
			chat.isChannelMain &&
			! chat.archived &&
			( general ? isDefaultChannelChat( chat, sites, site?.id ) : chat.channelId === channelId )
	);
	const title = ! session.isChannelMain && ( session.title || session.firstPrompt );
	return (
		<div className={ styles.breadcrumb }>
			<HashIcon aria-hidden="true" />
			{ session.isChannelMain ? (
				<span>{ name }</span>
			) : main ? (
				<Link to="/sessions/$sessionId" params={ { sessionId: main.id } }>
					{ name }
				</Link>
			) : (
				<button
					type="button"
					onClick={ () =>
						void openMain( channelId, true, general ? site : undefined )
							.then( ( sessionId ) =>
								navigate( { to: '/sessions/$sessionId', params: { sessionId } } )
							)
							.catch( ( error ) =>
								toast.error( __( 'Couldn’t open the channel' ), {
									description: errorMessage( error ),
								} )
							)
					}
				>
					{ name }
				</button>
			) }
			{ title && (
				<>
					<ChevronRightIcon aria-hidden="true" />
					<span aria-current="page">{ title }</span>
				</>
			) }
		</div>
	);
}
