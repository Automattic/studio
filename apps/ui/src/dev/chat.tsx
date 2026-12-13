import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { useState } from 'react';
import { Conversation } from '@/features/chats/session-view/conversation';
import { chatSamples, sampleImage, type ChatSample } from './chat-samples';
import { renderPlayground } from './playground';
import styles from './style.module.css';

const startedAt = Date.now();

function Sample( { sample }: { sample: ChatSample } ) {
	const [ answers, setAnswers ] = useState< Record< string, string > >( {} );
	const [ writing, setWriting ] = useState< string | null >( null );
	const complete = sample.pendingQuestions?.every(
		( question ) => answers[ question ] !== undefined
	);
	const [ shownQuestion, setShownQuestion ] = useState< string | null >( null );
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
						eventCount: sample.entries.length,
					},
					entries: sample.entries,
				} }
				isRunning={ !! sample.running && ! complete }
				startedAt={ sample.running ? startedAt : null }
				pendingQuestions={ new Set( complete ? [] : sample.pendingQuestions ) }
				pendingAnswers={ answers }
				freeFormQuestion={ writing }
				shownQuestion={ shownQuestion }
				onShowQuestion={ ( next ) => {
					setWriting( null );
					setShownQuestion( next );
				} }
				onAnswerQuestion={ ( question, label ) =>
					setAnswers( ( current ) => ( { ...current, [ question ]: label } ) )
				}
				onChooseFreeForm={ setWriting }
			/>
		</section>
	);
}

const decisions = new URLSearchParams( location.search ).has( 'decisions' );
const samples = decisions
	? chatSamples.filter( ( sample ) => sample.pendingQuestions?.length )
	: chatSamples;
renderPlayground(
	decisions ? 'Questions and approvals' : 'Chat transcript',
	samples.map( ( sample ) => <Sample key={ sample.title } sample={ sample } /> ),
	{
		readLocalMediaFile: async ( path ) => ( {
			name: path,
			mimeType: 'image/svg+xml',
			data: new TextEncoder().encode( sampleImage( path ) ).buffer as ArrayBuffer,
		} ),
	}
);
