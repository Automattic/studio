import { toBase64 } from './bytes';
import type { ToolContext, ToolResult } from './tools/define-tool';
import type { Capabilities } from '@studio/agent/core/designer';

/** What a design step asks a model. */
export type DesignQuestion = Parameters< Capabilities[ 'text' ] >[ 0 ];

/** A design step that stops for the agent's answers, and goes on in the call that brings them. */
interface Step {
	call: ToolContext;
	stop: AbortController;
	outcome: Promise< ToolResult >;
	done: boolean;
	askedAt: number;
	/** What the agent was already given, by the name it goes by. */
	given: Map< unknown, string >;
}

interface OpenQuestion extends DesignQuestion {
	step: Step;
	resolve: ( answer: string ) => void;
}

// Questions asked together, such as one per brand, go to the agent in one round.
const GATHER_MS = 1000;
const CHECK_MS = 100;

const open = new Map< string, OpenQuestion >();
let asked = 0;

function ask( step: Step, question: DesignQuestion ): Promise< string > {
	return new Promise( ( resolve, reject ) => {
		const id = `q${ ++asked }`;
		open.set( id, { ...question, step, resolve } );
		step.askedAt = Date.now();
		step.stop.signal.addEventListener( 'abort', () => {
			open.delete( id );
			reject( step.stop.signal.reason );
		} );
	} );
}

function questionsOf( step: Step ): ToolResult {
	const content: ToolResult[ 'content' ] = [];
	const say = ( text: string ) => content.push( { type: 'text', text } );
	// Instructions, documents and pictures several questions share are given once.
	const give = ( what: unknown, kind: string, show: ( name: string ) => void ) => {
		const before = step.given.get( what );
		const name = before ?? `${ kind } ${ step.given.size + 1 }`;
		if ( ! before ) {
			step.given.set( what, name );
			show( name );
		}
		return name;
	};
	say(
		'You are the designer of this site: this step goes on once you answer the questions below. Give each the thought its instructions ask for, then call `answer_design` with all the answers, each only the JSON its question asks for.'
	);
	for ( const [ id, { step: of, instructions, messages } ] of open ) {
		if ( of !== step ) {
			continue;
		}
		const follow = give( instructions, 'Instructions', ( name ) =>
			say( `# ${ name }\n\n${ instructions }` )
		);
		say( `# Question ${ id }, following ${ follow }` );
		// The agent has its earlier answer, and what that answered, in its own conversation.
		const from = messages.map( ( { role } ) => role ).lastIndexOf( 'assistant' ) + 1;
		for ( const { content: parts } of messages.slice( from ) ) {
			if ( typeof parts === 'string' ) {
				say( parts );
				continue;
			}
			for ( const part of parts ) {
				const name =
					part.type === 'text'
						? give( part.text, 'Text', () => say( part.text ) )
						: give( part.bytes, 'Picture', () =>
								content.push( {
									type: 'image',
									data: toBase64( part.bytes ),
									mimeType: part.mediaType,
								} )
						  );
				say( `(${ name })` );
			}
		}
	}
	return { content };
}

async function goOn( step: Step, call: ToolContext ): Promise< ToolResult > {
	step.call = call;
	const stop = () => step.stop.abort( call.signal?.reason );
	call.signal?.addEventListener( 'abort', stop );
	try {
		while ( ! step.done ) {
			const waits = [ ...open.values() ].some( ( question ) => question.step === step );
			if ( waits && Date.now() - step.askedAt >= GATHER_MS ) {
				return questionsOf( step );
			}
			await new Promise( ( resolve ) => setTimeout( resolve, CHECK_MS ) );
		}
		return await step.outcome;
	} finally {
		call.signal?.removeEventListener( 'abort', stop );
	}
}

/** Lets a design step ask the agent that calls it, when the agent can design the site itself. */
export const askingTheAgent =
	< Args >( run: ( args: Args, context: ToolContext ) => Promise< ToolResult > ) =>
	async ( args: Args, context: ToolContext ): Promise< ToolResult > => {
		if ( ! context.host.agentDesigns ) {
			return run( args, context );
		}
		const step: Step = {
			call: context,
			stop: new AbortController(),
			outcome: Promise.resolve( { content: [] } ),
			done: false,
			askedAt: 0,
			given: new Map(),
		};
		step.outcome = run( args, {
			...context,
			signal: step.stop.signal,
			onProgress: ( ...progress ) => step.call.onProgress( ...progress ),
			askAgent: ( question ) => ask( step, question ),
		} );
		const finish = () => {
			step.done = true;
		};
		step.outcome.then( finish, finish );
		return goOn( step, context );
	};

/** Brings the agent's answers to the step that asked, and goes on with it. */
export async function answerDesign(
	answers: { question: string; answer: string }[],
	context: ToolContext
): Promise< ToolResult > {
	const questions = answers.map( ( { question } ) => open.get( question ) );
	const step = questions[ 0 ]?.step;
	if ( ! step || questions.some( ( question ) => question?.step !== step ) ) {
		throw new Error(
			`Answer the open questions of one step (${
				[ ...open.keys() ].join( ', ' ) || 'there are none'
			}). When its questions are gone, run the step again.`
		);
	}
	for ( const { question, answer } of answers ) {
		open.get( question )?.resolve( answer );
		open.delete( question );
	}
	return goOn( step, context );
}
