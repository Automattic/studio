import {
	Button,
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	IconButton,
	Spinner,
	Textarea,
} from '@studio/ds';
import {
	ArrowLeftIcon,
	ArrowUpIcon,
	ExternalLinkIcon,
	RotateCwIcon,
	SquareIcon,
	SquarePenIcon,
	TrashIcon,
} from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import {
	removeLiveSite,
	startNewLiveSiteConversation,
	useLiveSitesState,
	type LiveSite,
	type LiveSiteMessage,
} from '@/data/live-sites';
import { Markdown } from '@/features/chats';
import { isElectron, WebviewSurface } from '@/features/sites';
import { LiveSitesHeader } from './live-sites-header';
import styles from './style.module.css';
import { useSiteAgentTurn } from './use-site-agent-turn';
import type { TurnState } from './turn';
import type { FormEvent, KeyboardEvent } from 'react';

function Message( { message }: { message: LiveSiteMessage } ) {
	if ( message.role === 'user' ) {
		return <div className={ styles.userMessage }>{ message.text }</div>;
	}
	if ( message.failed ) {
		return (
			<div className={ styles.failedMessage } role="alert">
				{ message.text }
			</div>
		);
	}
	return (
		<div className={ styles.agentMessage }>
			<Markdown>{ message.text }</Markdown>
		</div>
	);
}

function RunningTurn( { turn }: { turn: TurnState } ) {
	return (
		<>
			{ turn.replies.map( ( text, index ) => (
				<div key={ index } className={ styles.agentMessage }>
					<Markdown>{ text }</Markdown>
				</div>
			) ) }
			<div className={ styles.step } role="status">
				<Spinner />
				<span>{ turn.step ?? __( 'Working on your site…' ) }</span>
			</div>
		</>
	);
}

function LivePreview( { site, reloadNonce }: { site: LiveSite; reloadNonce: number } ) {
	return (
		<div className={ styles.previewSurface }>
			{ isElectron() ? (
				<WebviewSurface url={ site.url } reloadNonce={ reloadNonce } inspector={ false } />
			) : (
				<iframe
					key={ reloadNonce }
					className={ styles.previewFrame }
					src={ site.url }
					title={ site.name }
				/>
			) }
		</div>
	);
}

function Workspace( { site }: { site: LiveSite } ) {
	const connector = useConnector();
	const navigate = useNavigate();
	const conversation = useLiveSitesState().conversations[ site.blogId ];
	const messages = conversation?.messages ?? [];
	const [ reloadNonce, setReloadNonce ] = useState( 0 );
	const reload = useCallback( () => setReloadNonce( ( nonce ) => nonce + 1 ), [] );
	const { turn, send, cancel } = useSiteAgentTurn( site.blogId, reload );
	const [ draft, setDraft ] = useState( '' );
	const transcriptRef = useRef< HTMLDivElement >( null );

	useEffect( () => {
		const transcript = transcriptRef.current;
		if ( transcript ) transcript.scrollTop = transcript.scrollHeight;
	}, [ messages.length, turn ] );

	const submit = ( event?: FormEvent ) => {
		event?.preventDefault();
		const text = draft.trim();
		if ( ! text || turn ) return;
		setDraft( '' );
		void send( text );
	};
	const onKeyDown = ( event: KeyboardEvent< HTMLTextAreaElement > ) => {
		if ( event.key === 'Enter' && ! event.shiftKey && ! event.nativeEvent.isComposing ) {
			submit( event );
		}
	};

	return (
		<div className={ styles.page }>
			<LiveSitesHeader>
				<IconButton
					icon={ <ArrowLeftIcon /> }
					label={ __( 'All live sites' ) }
					onClick={ () => void navigate( { to: '/live-sites' } ) }
				/>
				<h1 className={ styles.headerTitle }>{ site.name }</h1>
				<span className={ styles.headerUrl }>{ site.url.replace( /^https?:\/\//, '' ) }</span>
				<span className={ styles.headerActions }>
					<IconButton
						icon={ <SquarePenIcon /> }
						label={ __( 'New chat' ) }
						disabled={ !! turn }
						onClick={ () => startNewLiveSiteConversation( site.blogId ) }
					/>
					<IconButton
						icon={ <TrashIcon /> }
						label={ __( 'Remove live site' ) }
						destructive
						disabled={ !! turn }
						onClick={ () => {
							removeLiveSite( site.blogId );
							void navigate( { to: '/live-sites' } );
						} }
					/>
				</span>
			</LiveSitesHeader>
			<div className={ styles.workspace }>
				<section className={ styles.chat } aria-label={ __( 'Chat' ) }>
					<div ref={ transcriptRef } className={ styles.transcript }>
						{ messages.length === 0 && ! turn ? (
							<p className={ styles.muted }>
								{ __(
									'Ask the site’s agent for a change. It edits the live site, so visitors see the change right away.'
								) }
							</p>
						) : null }
						{ messages.map( ( message ) => (
							<Message key={ message.id } message={ message } />
						) ) }
						{ turn ? <RunningTurn turn={ turn } /> : null }
					</div>
					<form className={ styles.composer } onSubmit={ submit }>
						<Textarea
							className={ styles.composerInput }
							aria-label={ __( 'Message the site’s agent' ) }
							placeholder={ __( 'Ask for a change to the live site' ) }
							value={ draft }
							rows={ 2 }
							onChange={ ( event ) => setDraft( event.target.value ) }
							onKeyDown={ onKeyDown }
						/>
						{ turn ? (
							<IconButton
								variant="outline"
								icon={ <SquareIcon /> }
								label={ __( 'Stop' ) }
								onClick={ cancel }
							/>
						) : (
							<IconButton
								type="submit"
								variant="accent"
								icon={ <ArrowUpIcon /> }
								label={ __( 'Send' ) }
								disabled={ ! draft.trim() }
							/>
						) }
					</form>
				</section>
				<section className={ styles.preview } aria-label={ __( 'Live site preview' ) }>
					<div className={ styles.previewToolbar }>
						<span className={ styles.previewUrl }>{ site.url }</span>
						<IconButton icon={ <RotateCwIcon /> } label={ __( 'Reload' ) } onClick={ reload } />
						<IconButton
							icon={ <ExternalLinkIcon /> }
							label={ __( 'Open in browser' ) }
							onClick={ () => void connector.openExternalUrl( site.url ) }
						/>
					</div>
					<LivePreview site={ site } reloadNonce={ reloadNonce } />
				</section>
			</div>
		</div>
	);
}

// A live site's chat with its own agent, next to the live site itself.
export function LiveSiteWorkspace( { blogId }: { blogId: number } ) {
	const navigate = useNavigate();
	const site = useLiveSitesState().sites.find( ( item ) => item.blogId === blogId );
	if ( ! site ) {
		return (
			<div className={ styles.page }>
				<LiveSitesHeader />
				<Empty>
					<EmptyHeader>
						<EmptyDescription>
							{ __( 'This live site isn’t in WordPress Studio.' ) }
						</EmptyDescription>
					</EmptyHeader>
					<EmptyContent>
						<Button onClick={ () => void navigate( { to: '/live-sites' } ) }>
							{ __( 'All live sites' ) }
						</Button>
					</EmptyContent>
				</Empty>
			</div>
		);
	}
	return <Workspace key={ blogId } site={ site } />;
}
