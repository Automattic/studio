import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { lazy, Suspense, useRef, useState, type RefObject } from 'react';
import { useOrganizationBots } from '@/data/queries/use-organization-bots';
import { useEditSiteBot, useSaveChannel } from '@/data/queries/use-site-conversations';
import { useSiteMembers } from '@/data/queries/use-site-members';
import { BotRepliesField } from './channel-dialog';
import { LocalMembersDialog } from './local-members';
import { MembersDialog } from './members';
import type { SiteDetails } from '@/data/core';
import type { SiteChannel, SiteChannelSettings } from '@studio/providers';

const EditBotDialog = lazy( async () => ( {
	default: ( await import( '@/features/settings' ) ).EditBotDialog,
} ) );
const LiveBotEditDialog = lazy( async () => ( {
	default: ( await import( '@/features/settings' ) ).LiveBotEditDialog,
} ) );

type DialogProps = {
	returnFocus: RefObject< HTMLButtonElement | null >;
	onClose: () => void;
};

export function LiveChannelBots( {
	site,
	channel,
	canUpdate,
	...dialog
}: DialogProps & { site: SiteDetails; channel: SiteChannel; canUpdate: boolean } ) {
	const { members, save } = useSiteMembers(
		site,
		channel.mainConversationId ?? undefined,
		channel.id
	);
	const saveChannel = useSaveChannel();
	const [ replies, setReplies ] = useState< SiteChannelSettings[ 'botReplies' ] >();
	return (
		<MembersDialog
			{ ...dialog }
			botsOnly
			channelName={ channel.name || __( 'Untitled channel' ) }
			members={ members }
			onSave={ save }
			loadingLabel={ __( 'Connecting to your site…' ) }
			renderBotSettings={ ( bot ) => <LiveBotSettings site={ site } bot={ bot } /> }
			channelReplies={
				channel.botReplies !== undefined
					? {
							canUpdate,
							render: ( pending ) => (
								<BotRepliesField
									site={ site }
									channel={ channel }
									value={ replies === undefined ? channel.botReplies! : replies }
									disabled={ pending || ! canUpdate }
									onChange={ setReplies }
								/>
							),
							save:
								replies !== undefined && replies !== channel.botReplies
									? async () => {
											await saveChannel( site, { botReplies: replies }, channel.id );
											setReplies( undefined );
									  }
									: undefined,
					  }
					: undefined
			}
		/>
	);
}

export function LocalChannelBots( {
	id,
	name,
	...dialog
}: DialogProps & { id: string; name: string } ) {
	const bots = useOrganizationBots( { enabled: true } );
	return (
		<LocalMembersDialog
			{ ...dialog }
			botsOnly
			channel={ id }
			channelName={ name }
			bots={ bots.data }
			botsError={ bots.error }
			renderBotSettings={ ( bot ) => <BotSettings id={ bot.id } /> }
		/>
	);
}

function LiveBotSettings( {
	site,
	bot,
}: {
	site: SiteDetails;
	bot: { id: string; name: string };
} ) {
	// The editor checks site-wide access, which channel permissions don't grant.
	const { details } = useEditSiteBot( site, bot.id, () => {} );
	return details.data ? <BotSettings id={ bot.id } live={ { site, bot } } /> : null;
}

function BotSettings( {
	id,
	live,
}: {
	id: string;
	live?: { site: SiteDetails; bot: { id: string; name: string } };
} ) {
	const [ open, setOpen ] = useState( false );
	const trigger = useRef< HTMLButtonElement >( null );
	const onClose = () => setOpen( false );
	return (
		<div>
			<Button ref={ trigger } variant="outline" onClick={ () => setOpen( true ) }>
				{ __( 'Edit bot everywhere' ) }
			</Button>
			{ open && (
				<Suspense>
					{ live ? (
						<LiveBotEditDialog { ...live } onClose={ onClose } returnFocus={ trigger } />
					) : (
						<EditBotDialog id={ id } onClose={ onClose } finalFocus={ trigger } />
					) }
				</Suspense>
			) }
		</div>
	);
}
