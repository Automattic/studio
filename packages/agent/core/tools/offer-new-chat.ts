import { NEW_CHAT_OFFER_WIDGET } from '@studio/agent/protocol/chat-artifacts';
import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, READ_ONLY } from './define-tool';
import { textResult } from './utils';

export const offerNewChatTool = defineTool(
	'offer_new_chat',
	'Offers the user a new chat on a site you created for a project of its own, such as when they ask for a new or separate site from a chat that belongs to another site. This chat stays with its own site: the card you show starts the new chat with `prompt` as its first message. ' +
		'Call it right after site_create, then end your turn with one short sentence pointing at the card, and do no more work on the new site here unless the user replies here. ' +
		'Not for a site that serves this chat’s own work, such as a test copy or a scratch site you delete again: keep working here.',
	{
		site: Type.String( { description: 'The name or path of the site you created' } ),
		prompt: Type.String( {
			description:
				'The first message of the new chat, in the user’s voice and language: what they asked for and everything settled here that the work needs (audience, style, pages, content), since the new chat starts without this one’s history.',
		} ),
	},
	async ( args, context ) => {
		const site = await context.host.sites.resolve( args.site );
		return {
			...textResult(
				`Offered a new chat on "${ site.name }". End your turn: the user starts it from the card, or replies here to keep going in this chat.`
			),
			studioArtifacts: [
				{
					type: NEW_CHAT_OFFER_WIDGET,
					widgetProps: { siteId: site.id, siteName: site.name, prompt: args.prompt },
				},
			],
		};
	},
	{
		promptSnippet: 'Offer the user a new chat on a site created for a project of its own',
		title: () => __( 'Offer a new chat' ),
		annotations: READ_ONLY,
	}
);
