import { REPORT_ISSUE_URL } from '@studio/common/lib/docs-links';
import {
	Button,
	Checkbox,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldContent,
	FieldError,
	FieldGroup,
	FieldLabel,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Textarea,
} from '@studio/ds';
import { CheckIcon, ExternalLinkIcon, PlusIcon } from '@studio/ds/icons';
import { useMutation } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { createInterpolateElement } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { DiscardChangesDialog } from '@/features/dialogs';
import { useConnector } from '@/data/core';
import { useAuthUser, useWordPressAccountAction } from '@/data/queries/use-auth-user';
import { useSession } from '@/data/queries/use-sessions';
import { AccountPromptArtwork } from '@/features/account';
import { entriesToTranscriptItems } from '@/features/chats';
import styles from './style.module.css';
import { transcriptToText } from './transcript-text';
import type { StudioFeedbackType } from '@studio/common/lib/feedback';

const getTypeOptions = (): Array< { value: StudioFeedbackType; label: string } > => [
	{ value: 'bug', label: __( 'Bug report' ) },
	{ value: 'request', label: __( 'Feature request' ) },
	{ value: 'general', label: __( 'General feedback' ) },
];

const getAreaOptions = () => [
	{ value: 'new-site', label: __( 'New site' ) },
	{ value: 'blueprints', label: __( 'Blueprints' ) },
	{ value: 'import', label: __( 'Import' ) },
	{ value: 'agent', label: __( 'Agent' ) },
	{ value: 'preview', label: __( 'Preview' ) },
	{ value: 'sync', label: __( 'Sync' ) },
	{ value: 'publishing', label: __( 'Publishing' ) },
];

interface FeedbackDraft {
	type: StudioFeedbackType | null;
	areas: string[];
	message: string;
	transcriptSessionId?: string;
}

const emptyDraft: FeedbackDraft = { type: null, areas: [], message: '' };

/**
 * Sends feedback to the WordPress Studio team without going through a chat. Opened by
 * the `feedback` search param (`?feedback=true`).
 */
export function FeedbackDialog() {
	const navigate = useNavigate();
	const user = useAuthUser();
	const { feedback } = useSearch( { strict: false } ) as { feedback?: true };
	const [ draft, setDraft ] = useState( emptyDraft );
	const [ dirty, setDirty ] = useState( false );
	const [ discard, setDiscard ] = useState( false );
	useEffect( () => {
		if ( ! feedback ) setDiscard( false );
	}, [ feedback ] );
	const close = () => {
		setDraft( emptyDraft );
		setDirty( false );
		void navigate( {
			to: '.',
			state: true,
			search: ( { feedback: _feedback, ...rest }: Record< string, unknown > ) => rest,
			replace: true,
		} );
	};

	return (
		<Dialog
			open={ !! feedback }
			onOpenChange={ ( open ) => {
				if ( ! open ) {
					if ( dirty ) setDiscard( true );
					else close();
				}
			} }
		>
			<DialogContent layout={ user.isSuccess && ! user.data ? 'illustrated' : 'compact' }>
				<FeedbackForm
					draft={ draft }
					setDirty={ setDirty }
					onChange={ ( changes ) => setDraft( ( current ) => ( { ...current, ...changes } ) ) }
					onSent={ () => setDraft( ( current ) => ( current === draft ? emptyDraft : current ) ) }
				/>
			</DialogContent>
			<DiscardChangesDialog
				open={ !! feedback && discard }
				onOpenChange={ setDiscard }
				onDiscard={ () => {
					setDiscard( false );
					close();
				} }
			/>
		</Dialog>
	);
}

function FeedbackForm( {
	draft,
	onChange,
	onSent,
	setDirty,
}: {
	draft: FeedbackDraft;
	onChange: ( changes: Partial< FeedbackDraft > ) => void;
	onSent: () => void;
	setDirty: ( dirty: boolean ) => void;
} ) {
	const formRef = useRef< HTMLFormElement >( null );
	const connector = useConnector();
	const user = useAuthUser();
	const { promptRef, ...account } = useWordPressAccountAction( {
		source: 'settings',
		trackExposure: user.data === null,
	} );
	const { sessionId } = useParams( { strict: false } ) as { sessionId?: string };
	const session = useSession( sessionId );
	const transcript = useMemo(
		() =>
			session.data ? transcriptToText( entriesToTranscriptItems( session.data.entries ) ) : '',
		[ session.data ]
	);
	const { type, areas, message } = draft;
	const includeTranscript = !! sessionId && draft.transcriptSessionId === sessionId;
	const messageId = useId();
	const transcriptId = useId();
	const send = useMutation( {
		mutationFn: ( feedback: { type: StudioFeedbackType; message: string } ) =>
			connector.sendFeedback!( feedback ),
	} );
	const options = getTypeOptions();

	if ( user.isSuccess && ! user.data ) {
		return (
			<>
				<DialogHeader illustration={ <AccountPromptArtwork showStudioIcon /> }>
					<DialogTitle>{ __( 'Send feedback' ) }</DialogTitle>
					<DialogDescription>
						{ account.offlineMessage ??
							__( 'Share ideas and report problems with the WordPress Studio team.' ) }
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					{ account.error && <FieldError>{ errorMessage( account.error ) }</FieldError> }
					<Button
						ref={ promptRef }
						variant="accent"
						size="xl"
						disabled={ !! account.offlineMessage }
						onClick={ () => account.mutate() }
					>
						{ account.label }
					</Button>
					<Button
						variant="muted-ghost"
						onClick={ () => void connector.openExternalUrl( REPORT_ISSUE_URL ) }
					>
						{ __( 'Report an issue on GitHub' ) }
						<ExternalLinkIcon data-icon="inline-end" />
					</Button>
				</DialogFooter>
			</>
		);
	}

	if ( send.isSuccess ) {
		return (
			<>
				<DialogHeader>
					<DialogTitle>{ __( 'Feedback sent' ) }</DialogTitle>
					<DialogDescription>
						{ createInterpolateElement(
							sprintf(
								/* translators: %s: the ID the feedback service assigned to the report */
								__(
									'Thanks for helping improve WordPress Studio. The reference ID for your feedback submission is <id>%s</id>.'
								),
								String( send.data.feedbackId )
							),
							{ id: <strong /> }
						) }
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<DialogClose render={ <Button variant="accent" /> }>{ __( 'Done' ) }</DialogClose>
				</DialogFooter>
			</>
		);
	}

	const sending = send.isPending;
	const canSend = message.trim().length > 0 && ! sending && user.isSuccess;
	const submit = () => {
		if ( ! canSend ) return;
		const areaOptions = getAreaOptions();
		const report = areas.length
			? `Areas: ${ areaOptions
					.filter( ( area ) => areas.includes( area.value ) )
					.map( ( area ) => area.label )
					.join( ', ' ) }\n\n${ message.trim() }`
			: message.trim();
		const body =
			includeTranscript && transcript
				? `${ report }\n\n--- Chat transcript ---\n${ transcript }`
				: report;
		setDirty( false );
		void send
			.mutateAsync( { type: type ?? 'general', message: body } )
			.then( onSent )
			.catch( () => {
				if ( formRef.current?.isConnected && ! formRef.current.closest( '[data-closed]' ) )
					setDirty( true );
				else toast.error( __( 'Couldn’t send feedback' ) );
			} );
	};

	return (
		<form
			ref={ formRef }
			className={ styles.form }
			onSubmit={ ( event ) => {
				event.preventDefault();
				submit();
			} }
		>
			<DialogHeader>
				<DialogTitle>{ __( 'Send feedback' ) }</DialogTitle>
				<DialogDescription>
					{ __( 'Tell us what happened or what you’d like to improve.' ) }
				</DialogDescription>
			</DialogHeader>
			<FieldGroup>
				<Field>
					<FieldLabel>{ __( 'Topic' ) }</FieldLabel>
					<Select
						items={ options }
						value={ type }
						disabled={ sending }
						onValueChange={ ( next ) => next && onChange( { type: next as StudioFeedbackType } ) }
					>
						<SelectTrigger fullWidth aria-label={ __( 'Feedback type' ) }>
							<SelectValue placeholder={ __( 'Choose a topic' ) } />
						</SelectTrigger>
						<SelectContent>
							{ options.map( ( option ) => (
								<SelectItem key={ option.value } value={ option.value }>
									{ option.label }
								</SelectItem>
							) ) }
						</SelectContent>
					</Select>
				</Field>
				<Field>
					<FieldLabel>{ __( 'Area' ) }</FieldLabel>
					<div className={ styles.areas } role="group" aria-label={ __( 'Feedback areas' ) }>
						{ getAreaOptions().map( ( area ) => {
							const selected = areas.includes( area.value );
							return (
								<Button
									key={ area.value }
									type="button"
									shape="round"
									aria-pressed={ selected }
									disabled={ sending }
									onClick={ () =>
										onChange( {
											areas: selected
												? areas.filter( ( value ) => value !== area.value )
												: [ ...areas, area.value ],
										} )
									}
								>
									{ selected ? (
										<CheckIcon data-icon="inline-start" />
									) : (
										<PlusIcon data-icon="inline-start" />
									) }
									{ area.label }
								</Button>
							);
						} ) }
					</div>
				</Field>
				<Field>
					<FieldLabel htmlFor={ messageId }>{ __( 'Message' ) }</FieldLabel>
					<Textarea
						id={ messageId }
						sizing="fixed"
						rows={ 6 }
						value={ message }
						disabled={ sending }
						placeholder={ __( 'Share details (required)' ) }
						onChange={ ( event ) => {
							onChange( { message: event.target.value } );
							setDirty( !! event.target.value.trim() );
						} }
						autoFocus
					/>
					<FieldError>
						{ user.error
							? errorMessage( user.error )
							: send.error
							? errorMessage( send.error )
							: null }
					</FieldError>
				</Field>
				{ transcript ? (
					<Field orientation="horizontal">
						<Checkbox
							id={ transcriptId }
							checked={ includeTranscript }
							onCheckedChange={ ( checked ) =>
								onChange( { transcriptSessionId: checked ? sessionId : undefined } )
							}
							disabled={ sending }
						/>
						<FieldContent>
							<FieldLabel htmlFor={ transcriptId } tone="muted">
								{ __( 'Include this chat’s transcript' ) }
							</FieldLabel>
						</FieldContent>
					</Field>
				) : null }
			</FieldGroup>
			<DialogFooter>
				<DialogClose render={ <Button /> } disabled={ sending }>
					{ __( 'Cancel' ) }
				</DialogClose>
				<Button type="submit" variant="accent" loading={ sending } disabled={ ! canSend }>
					{ __( 'Send' ) }
				</Button>
			</DialogFooter>
		</form>
	);
}
