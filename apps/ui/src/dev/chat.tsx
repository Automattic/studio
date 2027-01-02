import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { useState } from 'react';
import { Conversation } from '@/features/chats/session-view/conversation';
import { BotStepPicker } from '@/features/chats/site-conversation/bot-step-picker';
import { BotSteps, groupBotSteps } from '@/features/chats/site-conversation/bot-steps';
import { botStepOptions } from '@/data/bot-step-preference';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import { BotStatusLine } from '@/features/chats/site-conversation/bot-status';
import { BotAnswers, effectiveAnswers } from '@/features/chats/site-conversation/bot-answers';
import { Composer } from '@/features/composer';
import { DEFAULT_PROVIDER_ID, getDefaultAiModel } from '@studio/providers';
import type { SiteBotPolicy, SiteConversationStatus } from '@studio/providers';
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
function BotStepSample() {
	const earlier = new Date( startedAt - 32_000 ).toISOString();
	const { byReply, standalone } = groupBotSteps(
		[
			{
				id: 'c1',
				runId: 'review',
				role: 'assistant',
				text: '',
				createdAt: earlier,
				step: {
					kind: 'call',
					callId: 'one',
					label: 'Reading a file',
					name: 'read',
					input: { menu: 'primary' },
				},
			},
			{
				id: 'r1',
				runId: 'review',
				role: 'assistant',
				text: '',
				step: { kind: 'result', callId: 'one', output: 'Home, Menu, Reservations', success: true },
			},
			{
				id: 'r2',
				runId: 'review',
				role: 'assistant',
				text: '',
				step: {
					kind: 'result',
					callId: 'two',
					label: 'Running a command',
					name: 'bash',
					success: false,
					withheld: true,
				},
			},
			{
				id: 'reply',
				runId: 'review',
				role: 'assistant',
				text: 'The new menu is live. I couldn’t check the draft page.',
				createdAt: new Date( startedAt ).toISOString(),
			},
			{
				id: 'c3',
				runId: 'active',
				role: 'assistant',
				text: '',
				createdAt: new Date( startedAt ).toISOString(),
				step: { kind: 'call', callId: 'three', label: 'Searching files', name: 'grep' },
			},
		],
		{ activity: [ { agent: 'Baker Bot', run_id: 'active', label: 'Checking links' } ] }
	);
	const before = new URLSearchParams( location.search ).has( 'before' );
	return (
		<>
			{ ! before && <BotStepPicker /> }
			{ ( before ? botStepOptions().slice( 0, 1 ) : botStepOptions() ).map(
				( { value, label } ) => (
					<section key={ value } className={ styles.section }>
						<h2 className={ styles.sectionTitle }>{ before ? 'Baker Bot' : label }</h2>
						<UserTurn showActions={ false } text="Is the new menu live?" />
						{ ! before && <BotSteps group={ byReply.get( 'reply' )! } mode={ value } /> }
						<AssistantText
							text="The new menu is live. I couldn’t check the draft page."
							messageText="The new menu is live. I couldn’t check the draft page."
						/>
						{ ! before && <BotSteps group={ standalone.get( 'reply' )![ 0 ] } mode={ value } /> }
					</section>
				)
			) }
		</>
	);
}

const answerSamples: [ string, SiteBotPolicy, { inherits?: boolean }? ][] = [
	[
		'In a channel that follows everywhere',
		{ respond: 'mention', continue: 'addressed' },
		{ inherits: true },
	],
	[ 'When mentioned', { respond: 'mention', continue: 'addressed' } ],
	[ 'A mention in every message', { respond: 'mention' } ],
	[ 'When it fits a rule', { respond: 'always', criteria: 'Questions about the menu' } ],
	[ 'Custom', { respond: 'always', start: 'command' } ],
];

function BotAnswerSamples() {
	const [ changed, setChanged ] = useState< Record< string, SiteBotPolicy | undefined > >( {} );
	return answerSamples.map( ( [ title, policy, { inherits } = {} ] ) => (
		<section key={ title } className={ styles.section }>
			<h2 className={ styles.sectionTitle }>{ title }</h2>
			<BotAnswers
				bot={ {
					type: 'bot',
					id: 'franklin',
					name: 'Franklin',
					policy,
					overrides: {},
					policySource: {},
				} }
				members={ [] }
				answers={ changed[ title ] ?? effectiveAnswers( policy ) }
				local={ false }
				readOnly={ false }
				disabled={ false }
				reset={ false }
				inherits={ inherits }
				unchanged={ ! changed[ title ] }
				onReset={ () => setChanged( { ...changed, [ title ]: undefined } ) }
				onChange={ ( answers ) => setChanged( { ...changed, [ title ]: answers } ) }
			/>
		</section>
	) );
}

const params = new URLSearchParams( location.search );
const showSteps = params.has( 'bot-steps' );
const showStatuses = params.has( 'bot-status' );
const showRouting = params.has( 'bot-routing' );
renderPlayground(
	showSteps
		? 'Site bot steps'
		: showRouting
		? 'When a bot answers'
		: showStatuses
		? 'Bot status beside the composer'
		: decisions
		? 'Questions and approvals'
		: 'Chat transcript',
	showSteps ? (
		<BotStepSample />
	) : showRouting ? (
		<>
			<BotAnswerSamples />
			{ [ true, false ].map( ( addressed ) => (
				<section key={ String( addressed ) } className={ styles.section }>
					<h2 className={ styles.sectionTitle }>
						{ addressed ? 'Continuing with a bot' : 'No bot asked' }
					</h2>
					<Composer
						busy={ false }
						autoFocus={ false }
						model={ getDefaultAiModel( DEFAULT_PROVIDER_ID ) }
						recipients={ addressed ? () => [ 'Ledger' ] : undefined }
						noBotAsked={ ! addressed }
						onSend={ async () => {} }
						onInterrupt={ async () => {} }
					/>
				</section>
			) ) }
		</>
	) : showStatuses ? (
		statuses.map( ( [ title, status ] ) => (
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
	) : (
		samples.map( ( sample ) => <Sample key={ sample.title } sample={ sample } /> )
	),
	{
		readLocalMediaFile: async ( path ) => ( {
			name: path,
			mimeType: 'image/svg+xml',
			data: new TextEncoder().encode( sampleImage( path ) ).buffer as ArrayBuffer,
		} ),
	}
);
