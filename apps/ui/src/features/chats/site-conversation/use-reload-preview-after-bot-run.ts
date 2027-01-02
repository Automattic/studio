import { useEffect, useRef } from 'react';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import type { SiteConversation } from '@/data/core';
import type { BotRunSteps, groupBotSteps } from './bot-steps';

const readOnlyTools = new Set( [
	'read',
	'read_file',
	'ls',
	'list_files',
	'list_directory',
	'find',
	'grep',
	'glob',
	'search_files',
	'web_search',
	'websearch',
	'web_fetch',
	'webfetch',
] );

const changedSite = ( { rows }: BotRunSteps ) =>
	rows.some(
		( { call, result } ) =>
			call?.withheld ||
			result?.withheld ||
			! readOnlyTools.has( ( call?.name ?? result?.name ?? '' ).toLowerCase() )
	);

export function useReloadPreviewAfterBotRun(
	siteId: string,
	conversation: SiteConversation | undefined,
	steps: ReturnType< typeof groupBotSteps >,
	refreshingOnOpen: boolean
) {
	const preview = useSessionPreviewActions();
	const previous = useRef< SiteConversation >( undefined );
	const finished = useRef( new Set< string >() );
	const changed = useRef( new Set< string >() );
	useEffect( () => {
		const before = previous.current;
		if ( ! before && refreshingOnOpen ) return;
		previous.current = conversation;
		if ( ! conversation ) return;
		if ( ! before || before.id !== conversation.id ) {
			finished.current.clear();
			changed.current.clear();
		}

		// Pagination prepends history; only steps after the last shared message are new.
		const oldMessages = new Set( before?.messages.map( ( { id } ) => id ) );
		let lastShared = conversation.messages.length - 1;
		while ( lastShared >= 0 && ! oldMessages.has( conversation.messages[ lastShared ].id ) ) {
			lastShared--;
		}
		const loadingEarlier = ( before?.earlier ?? 0 ) > ( conversation.earlier ?? 0 );
		const newMessages = new Set(
			lastShared < 0 && loadingEarlier
				? []
				: conversation.messages.slice( lastShared + 1 ).map( ( { id } ) => id )
		);
		const active = new Set( conversation.activity?.map( ( { run_id } ) => run_id ) );
		const wasActive = new Set( before?.activity?.map( ( { run_id } ) => run_id ) );
		for ( const run of [ ...steps.byReply.values(), ...[ ...steps.standalone.values() ].flat() ] ) {
			if ( finished.current.has( run.id ) ) continue;
			const eligible =
				run.running ||
				wasActive.has( run.id ) ||
				( before?.id === conversation.id && newMessages.has( run.lastStepId ) );
			if ( eligible && changedSite( run ) ) changed.current.add( run.id );
			if ( run.running ) active.add( run.id );
			else finished.current.add( run.id );
		}
		for ( const id of changed.current ) {
			if ( active.has( id ) ) continue;
			changed.current.delete( id );
			finished.current.add( id );
			// A closed panel keeps its page loaded, so it reloads too, and stays closed.
			if ( preview?.current().siteId === siteId ) preview.reload();
		}
	}, [ conversation, preview, refreshingOnOpen, siteId, steps ] );
}
