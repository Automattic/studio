import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { useState } from 'react';
import { Conversation } from '@/features/chats/session-view/conversation';
import { BotStatusLine } from '@/features/chats/site-conversation/bot-status';
import { Composer } from '@/features/composer';
import { DEFAULT_PROVIDER_ID, getDefaultAiModel } from '@studio/providers';
import type { SiteConversationStatus } from '@studio/providers';
import { chatSamples, sampleImage, type ChatSample } from './chat-samples';
import { renderPlayground } from './playground';
import styles from './style.module.css';
import type { SessionEntry } from '@/data/core';

const startedAt = Date.now();

function Sample( { sample }: { sample: ChatSample } ) {
	const [ answers, setAnswers ] = useState< Record< string, string > >( {} );
	const complete = sample.pendingQuestions?.every(
		( question ) => answers[ question ] !== undefined
	);
	const [ replies, setReplies ] = useState< SessionEntry[] >( [] );
	const entries = [ ...sample.entries, ...replies ];
	return (
		<section className={ styles.section } aria-label={ sample.title }>
			<h2 className={ styles.sectionTitle }>{ sample.title }</h2>
			<Conversation
				data={ {
					summary: {
						id: sample.title,
						filePath: '',
						createdAt: '',
						updatedAt: '',
						eventCount: entries.length,
					},
					entries,
				} }
				isRunning={ !! sample.running && ! complete }
				startedAt={ sample.running ? startedAt : null }
				pendingQuestions={ new Set( sample.pendingQuestions ) }
				pendingAnswers={ answers }
				onAnswerQuestion={ ( question, label ) =>
					setAnswers( ( current ) => ( { ...current, [ question ]: label } ) )
				}
				onQuestionReply={ ( entryId, question, text, action ) => {
					if ( action !== 'send' ) return;
					setReplies( ( current ) => [
						...current,
						{
							type: 'custom',
							id: `reply-${ current.length }`,
							parentId: null,
							timestamp: new Date().toISOString(),
							customType: 'studio.user_prompt',
							data: {
								text,
								source: 'prompt',
								reply: { sessionId: sample.title, entryId, excerpt: question },
							},
						} as SessionEntry,
					] );
				} }
			/>
		</section>
	);
}

const decisions = new URLSearchParams( location.search ).has( 'decisions' );
const samples = decisions
	? chatSamples.filter( ( sample ) => sample.pendingQuestions?.length )
	: chatSamples;
const wait = {
	agent: 'Franklin',
	wait_id: 'review',
	wake_at: new Date( Date.now() + 3600_000 ).toISOString(),
	reason: 'Reviewing five fixes',
};
const activity = [ { agent: 'Franklin', run_id: 'review', label: 'Reading the bridge code' } ];
const statuses: [ string, SiteConversationStatus ][] = [
	[ 'Working', { activeAgents: [ 'Franklin' ], activity } ],
	[ 'Waiting', { waitingAgents: [ wait ] } ],
	[
		'One-time reminder',
		{ waitingAgents: [ { ...wait, reason: 'Remind me to send the draft' } ] },
	],
	[ 'Waiting, requests fail', { waitingAgents: [ { ...wait, wait_id: 'fails' } ] } ],
	[ 'Idle', {} ],
	[ 'Needs you', { needsYouAgents: [ 'Franklin' ] } ],
	[ 'Offline', { offlineAgents: [ 'Franklin' ] } ],
	[
		'Several bots',
		{
			needsYouAgents: [ 'Ada' ],
			activeAgents: [ 'Max' ],
			waitingAgents: [ wait ],
			offlineAgents: [ 'Scout' ],
		},
	],
];
const showStatuses = new URLSearchParams( location.search ).has( 'bot-status' );
renderPlayground(
	showStatuses
		? 'Bot status beside the composer'
		: decisions
		? 'Questions and approvals'
		: 'Chat transcript',
	showStatuses
		? statuses.map( ( [ title, status ] ) => (
				<section key={ title } className={ styles.section }>
					<h2 className={ styles.sectionTitle }>{ title }</h2>
					<BotStatusLine
						status={ status }
						name={ ( id ) => id }
						locale="en"
						canChat={ () => true }
						requestWait={ async ( { wait_id: id } ) => {
							if ( id === 'fails' ) throw new Error();
							return 'accepted';
						} }
					/>
					<Composer
						busy={ false }
						autoFocus={ false }
						model={ getDefaultAiModel( DEFAULT_PROVIDER_ID ) }
						onSend={ async () => {} }
						onInterrupt={ async () => {} }
					/>
				</section>
		  ) )
		: samples.map( ( sample ) => <Sample key={ sample.title } sample={ sample } /> ),
	{
		readLocalMediaFile: async ( path ) => ( {
			name: path,
			mimeType: 'image/svg+xml',
			data: new TextEncoder().encode( sampleImage( path ) ).buffer as ArrayBuffer,
		} ),
	}
);
