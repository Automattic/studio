import { getMentions } from '@studio/agent/protocol/bot-mention';
import type { SiteConversation, SiteMember } from '@studio/providers';

type Message = SiteConversation[ 'messages' ][ number ];

export function shouldShowNoBotAsked(
	responders: string[] | undefined,
	members: SiteMember[] | undefined,
	mentions: ReturnType< typeof getMentions >,
	history: Message[],
	viewer?: string | null
) {
	return (
		responders?.length === 0 &&
		!! members?.some( ( member ) => member.type === 'bot' ) &&
		! mentions.some( ( mention ) => mention.type === 'user' ) &&
		! history.some(
			( message ) =>
				message.role === 'user' &&
				( message.mentions?.some( ( mention ) => mention.type === 'user' ) ||
					( message.authorId && viewer && `user:${ message.authorId }` !== viewer ) )
		)
	);
}

export function replyRecipients(
	text: string,
	members: SiteMember[] | undefined,
	chat: ( SiteConversation & { agentId?: string; fromChannel?: boolean } ) | undefined,
	origin?: Message
): string[] {
	const eligible = ( id: string ) =>
		members?.find(
			( member ) =>
				member.type === 'bot' &&
				member.id === id &&
				member.canChat !== false &&
				member.policy.respond !== 'never'
		);
	const mentions = getMentions( text );
	if ( mentions.length ) {
		return mentions.flatMap( ( mention ) => {
			const bot = mention.type === 'agent' && eligible( mention.id );
			return bot ? [ bot.name ] : [];
		} );
	}
	if ( ! chat ) return [];
	if ( ! chat.fromChannel && ! chat.channelId && chat.agentId ) {
		const bot = eligible( chat.agentId );
		return bot ? [ bot.name ] : [];
	}
	const history = origin
		? [ origin ]
		: [ ...( chat.origin ? [ chat.origin.message ] : [] ), ...chat.messages ];
	const last = history
		.reverse()
		.find(
			( message ) =>
				message.role === 'user' &&
				!! message.authorId &&
				`user:${ message.authorId }` === chat.viewer &&
				message.mentions?.length
		);
	return ( last?.mentions ?? [] ).flatMap( ( mention ) => {
		const bot = mention.type === 'agent' && eligible( mention.id );
		return bot &&
			bot.type === 'bot' &&
			bot.policy.continue === 'addressed' &&
			bot.policy.who !== 'owner' &&
			! Array.isArray( bot.policy.who )
			? [ bot.name ]
			: [];
	} );
}
