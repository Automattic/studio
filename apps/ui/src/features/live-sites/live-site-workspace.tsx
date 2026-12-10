import { isStudioChatImageMimeType } from '@studio/agent/protocol/chat-images';
import { getComposerClipboardFiles } from '@studio/agent/protocol/composer-attachments';
import {
	Button,
	DropOverlay,
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	IconButton,
	Spinner,
	Textarea,
} from '@studio/ds';
import {
	ArrowUpIcon,
	ExternalLinkIcon,
	FileImageIcon,
	PaperclipIcon,
	RotateCwIcon,
	SquareIcon,
	SquarePenIcon,
	TrashIcon,
} from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { getSiteAgentImagesError } from '@studio/providers/wpcom';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import {
	removeLiveSite,
	startNewLiveSiteConversation,
	useLiveSitesState,
	type LiveSite,
	type LiveSiteMessage,
} from '@/data/live-sites';
import {
	toComposerSendAttachments,
	useComposerAttachments,
	useFileDrop,
} from '@/data/use-composer-attachments';
import { Markdown } from '@/features/chats';
import { AttachmentChips } from '@/features/composer';
import { isElectron, WebviewSurface } from '@/features/sites';
import { LiveSitesHeader } from './live-sites-header';
import styles from './style.module.css';
import { useSiteAgentTurn } from './use-site-agent-turn';
import { getTurnMessages, isTurnOver, type TurnState } from './turn';
import type { ClipboardEvent, FormEvent, KeyboardEvent } from 'react';

// The server takes these image types only; other files need server support first.
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

function UserMessage( { message, previews }: { message: LiveSiteMessage; previews?: string[] } ) {
	const imageCount = message.imageCount ?? 0;
	return (
		<div className={ styles.userMessageGroup }>
			{ previews?.length ? (
				<ul className={ styles.userImages } aria-label={ __( 'Attached images' ) }>
					{ previews.map( ( src, index ) => (
						<li key={ index } className={ styles.userImage }>
							<img
								className={ styles.userImageContent }
								src={ src }
								alt={ __( 'Attached image' ) }
							/>
						</li>
					) ) }
				</ul>
			) : null }
			{ ! previews?.length && imageCount > 0 ? (
				<div className={ styles.userImagePlaceholder }>
					<FileImageIcon />
					{ sprintf(
						/* translators: %d: number of images sent with the message. */
						_n( '%d image', '%d images', imageCount ),
						imageCount
					) }
				</div>
			) : null }
			{ message.text ? <div className={ styles.userMessage }>{ message.text }</div> : null }
		</div>
	);
}

function Message( { message, previews }: { message: LiveSiteMessage; previews?: string[] } ) {
	if ( message.role === 'user' ) {
		return <UserMessage message={ message } previews={ previews } />;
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

function TurnStep( { turn }: { turn: TurnState } ) {
	return (
		<div className={ styles.step } role="status">
			<Spinner />
			<span>{ turn.step ?? __( 'Working on your site…' ) }</span>
		</div>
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
	const stored = conversation?.messages ?? [];
	const [ reloadNonce, setReloadNonce ] = useState( 0 );
	const reload = useCallback( () => setReloadNonce( ( nonce ) => nonce + 1 ), [] );
	const { turn, send, cancel, imagePreviews } = useSiteAgentTurn( site.blogId, reload );
	// What the running turn has said so far, under the ids it's stored with when the turn ends.
	const storedIds = new Set( stored.map( ( message ) => message.id ) );
	const messages = turn
		? [
				...stored,
				...getTurnMessages( turn ).filter( ( message ) => ! storedIds.has( message.id ) ),
		  ]
		: stored;
	const [ draft, setDraft ] = useState( '' );
	const transcriptRef = useRef< HTMLDivElement >( null );
	const fileInputRef = useRef< HTMLInputElement >( null );
	const [ chatNode, setChatNode ] = useState< HTMLElement | null >( null );
	const {
		error: attachError,
		setError: setAttachError,
		attachments,
		addFiles,
		removeAttachment,
		restore: restoreAttachments,
	} = useComposerAttachments();

	const addImages = useCallback(
		async ( files: FileList | File[] ) => {
			const list = Array.from( files );
			const images = list.filter( ( file ) => isStudioChatImageMimeType( file.type ) );
			await addFiles( images );
			if ( images.length < list.length ) {
				setAttachError( __( 'Only PNG, JPEG, WebP and GIF images can be attached.' ) );
			}
		},
		[ addFiles, setAttachError ]
	);
	const dropFiles = useCallback( ( files: FileList ) => void addImages( files ), [ addImages ] );
	const isDraggingFiles = useFileDrop( chatNode, dropFiles );

	useEffect( () => {
		const transcript = transcriptRef.current;
		if ( transcript ) transcript.scrollTop = transcript.scrollHeight;
	}, [ messages.length, turn?.step ] );

	const submit = ( event?: FormEvent ) => {
		event?.preventDefault();
		const text = draft.trim();
		const { images } = toComposerSendAttachments( attachments );
		if ( ( ! text && images.length === 0 ) || turn ) return;
		const imagesError = getSiteAgentImagesError( images );
		if ( imagesError ) {
			setAttachError( imagesError );
			return;
		}
		setDraft( '' );
		restoreAttachments( [] );
		void send( text, images );
	};
	const onPaste = ( event: ClipboardEvent< HTMLTextAreaElement > ) => {
		const files = getComposerClipboardFiles( event.clipboardData );
		if ( files.length === 0 ) return;
		event.preventDefault();
		void addImages( files );
	};
	const onKeyDown = ( event: KeyboardEvent< HTMLTextAreaElement > ) => {
		if ( event.key === 'Enter' && ! event.shiftKey && ! event.nativeEvent.isComposing ) {
			submit( event );
		}
	};

	return (
		<div className={ styles.page }>
			<LiveSitesHeader>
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
							void navigate( { to: '/' } );
						} }
					/>
				</span>
			</LiveSitesHeader>
			<div className={ styles.workspace }>
				<section ref={ setChatNode } className={ styles.chat } aria-label={ __( 'Chat' ) }>
					{ isDraggingFiles ? <DropOverlay>{ __( 'Drop images to attach' ) }</DropOverlay> : null }
					<div ref={ transcriptRef } className={ styles.transcript }>
						{ messages.length === 0 && ! turn ? (
							<p className={ styles.muted }>
								{ __(
									'Ask the site’s agent for a change. It edits the live site, so visitors see the change right away.'
								) }
							</p>
						) : null }
						{ messages.map( ( message ) => (
							<Message
								key={ message.id }
								message={ message }
								previews={ imagePreviews[ message.id ] }
							/>
						) ) }
						{ turn && ! isTurnOver( turn ) ? <TurnStep turn={ turn } /> : null }
					</div>
					<form className={ styles.composer } onSubmit={ submit }>
						{ attachments.length ? (
							<AttachmentChips
								attachments={ attachments }
								annotationsAttachment={ null }
								onRemove={ ( attachment ) => removeAttachment( attachment.id ) }
							/>
						) : null }
						{ attachError ? (
							<p className={ styles.attachError } role="alert">
								{ attachError }
							</p>
						) : null }
						<div className={ styles.composerRow }>
							<IconButton
								icon={ <PaperclipIcon /> }
								label={ __( 'Attach images' ) }
								disabled={ !! turn }
								onClick={ () => fileInputRef.current?.click() }
							/>
							<input
								ref={ fileInputRef }
								type="file"
								accept={ IMAGE_ACCEPT }
								multiple
								hidden
								aria-label={ __( 'Upload images' ) }
								onChange={ ( event ) => {
									if ( event.target.files ) void addImages( event.target.files );
									event.target.value = '';
								} }
							/>
							<Textarea
								className={ styles.composerInput }
								aria-label={ __( 'Message the site’s agent' ) }
								placeholder={ __( 'Ask for a change to the live site' ) }
								value={ draft }
								rows={ 2 }
								onChange={ ( event ) => setDraft( event.target.value ) }
								onKeyDown={ onKeyDown }
								onPaste={ onPaste }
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
									disabled={ ! draft.trim() && attachments.length === 0 }
								/>
							) }
						</div>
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
						<Button onClick={ () => void navigate( { to: '/' } ) }>
							{ __( 'Back to sites' ) }
						</Button>
					</EmptyContent>
				</Empty>
			</div>
		);
	}
	return <Workspace key={ blogId } site={ site } />;
}
