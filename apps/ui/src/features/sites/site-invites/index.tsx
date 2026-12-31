import {
	Alert,
	AlertDescription,
	AlertTitle,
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
	FieldDescription,
	FieldError,
	FieldGroup,
	FieldLabel,
	FieldTitle,
	Input,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Spinner,
} from '@studio/ds';
import { ALL_SITE_AGENTS } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { knownErrorDescription, showToast, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useSiteInvites } from '@/data/queries/use-site-invites';
import { CopyButton } from '@/features/clipboard';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { CreatedSiteInvite, SiteInvite, SiteInvites } from '@studio/providers';

const NEW_CHANNEL = 'new';

// Invites people to a live site's channel and the bots there, by a link anyone can use or by email.
export function SiteInvitesDialog( { site, onClose }: { site: SiteDetails; onClose: () => void } ) {
	const connector = useConnector();
	// Closing the dialog doesn't stop what it asked the site for, so a notice says how that went.
	const closed = useRef( false );
	useEffect( () => {
		closed.current = false;
		return () => {
			closed.current = true;
		};
	}, [] );
	const { invites, create, cancel } = useSiteInvites( site, {
		onCreated: ( { invite, url, email_sent: sent } ) => {
			if ( ! closed.current ) return;
			const id = `invite-${ invite.id }`;
			const show = ( label: string ) =>
				showToast( {
					id,
					intent: invite.email && ! sent ? 'warning' : 'success',
					title: __( 'Invite ready' ),
					description: describeInvite( invite, sent ),
					// The site gives the link only once, so it stays after it's copied.
					durationMs: 0,
					action: {
						label,
						dismissOnSuccess: false,
						onClick: async () => {
							await connector.copyText( url );
							show( __( 'Copied' ) );
						},
					},
				} );
			show( __( 'Copy link' ) );
		},
		onCreateError: ( error ) => {
			if ( ! closed.current ) return;
			toast.error( __( 'Couldn’t create invite' ), {
				description: knownErrorDescription( error ),
			} );
		},
		onCancelError: ( error ) => {
			if ( ! closed.current ) return;
			toast.error( __( 'Couldn’t cancel invite' ), {
				description: knownErrorDescription( error ),
			} );
		},
	} );
	const created = create.data;
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact">
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: site name. */ __( 'Invite people to %s' ),
							getRemoteSiteName( site.liveRemote?.site ?? site )
						) }
					</DialogTitle>
					<DialogDescription>
						{ __( 'They join a channel on your site and can chat with the bots you choose.' ) }
					</DialogDescription>
				</DialogHeader>
				{ created ? (
					<CreatedInvite created={ created } onAnother={ create.reset } />
				) : invites.data ? (
					<>
						<InviteForm data={ invites.data } create={ create } />
						<OpenInvites data={ invites.data } cancel={ cancel } />
					</>
				) : invites.error ? (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t load invites' ) }</AlertTitle>
						<AlertDescription>{ invites.error.message }</AlertDescription>
					</Alert>
				) : (
					<p role="status" className={ styles.loading }>
						<Spinner />
						{ __( 'Connecting to your site…' ) }
					</p>
				) }
			</DialogContent>
		</Dialog>
	);
}

type Invites = ReturnType< typeof useSiteInvites >;

function InviteForm( { data, create }: { data: SiteInvites; create: Invites[ 'create' ] } ) {
	const { agents, channels } = data;
	const id = useId();
	const [ email, setEmail ] = useState( '' );
	const [ access, setAccess ] = useState( 'chat' );
	const [ channel, setChannel ] = useState( String( channels[ 0 ]?.id ?? NEW_CHANNEL ) );
	const [ channelName, setChannelName ] = useState< string >( () => __( 'Team' ) );
	const [ chosen, setChosen ] = useState( agents.length === 1 ? [ agents[ 0 ].id ] : [] );
	const [ all, setAll ] = useState( false );
	const [ submitted, setSubmitted ] = useState( false );
	const channelInput = useRef< HTMLInputElement >( null );
	const address = email.trim();
	const isNew = channel === NEW_CHANNEL;
	const sending = create.isPending;
	const unnamed = isNew && ! channelName.trim();
	const noBots = ! all && ! chosen.length;
	const nameError = submitted && unnamed;
	const botsError = submitted && noBots;
	const accessOptions = [
		{ value: 'chat', label: __( 'Can chat' ) },
		{ value: 'edit', label: __( 'Can also edit the site' ) },
	];
	const channelOptions = [
		...channels.map( ( { id: value, name } ) => ( { value: String( value ), label: name } ) ),
		{ value: NEW_CHANNEL, label: __( 'New channel' ) },
	];
	const submit = ( event: FormEvent ) => {
		event.preventDefault();
		if ( sending ) return;
		setSubmitted( unnamed || noBots );
		if ( unnamed ) channelInput.current?.focus();
		if ( unnamed || noBots ) return;
		create.mutate( {
			invite: {
				channel: isNew ? { name: channelName.trim() } : Number( channel ),
				agents: all ? ALL_SITE_AGENTS : chosen,
				email: address,
				canEdit: access === 'edit',
			},
			onChannel: ( created ) => setChannel( String( created ) ),
		} );
	};
	return (
		<form className={ styles.form } onSubmit={ submit }>
			<FieldGroup>
				<Field>
					<FieldLabel htmlFor={ `${ id }-email` }>{ __( 'Email (optional)' ) }</FieldLabel>
					<Input
						id={ `${ id }-email` }
						type="email"
						value={ email }
						disabled={ sending }
						aria-describedby={ `${ id }-email-help` }
						onChange={ ( event ) => setEmail( event.target.value ) }
					/>
					<FieldDescription id={ `${ id }-email-help` }>
						{ address
							? __( 'The invite works once, for this address, within 7 days.' )
							: __( 'Leave empty for a link anyone can use for 7 days.' ) }
					</FieldDescription>
				</Field>
				{ address && (
					<Field>
						<FieldLabel htmlFor={ `${ id }-access` }>{ __( 'Access' ) }</FieldLabel>
						<Select
							items={ accessOptions }
							value={ access }
							disabled={ sending }
							onValueChange={ ( next ) => next && setAccess( next ) }
						>
							<SelectTrigger id={ `${ id }-access` } fullWidth>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{ accessOptions.map( ( { value, label } ) => (
									<SelectItem key={ value } value={ value }>
										{ label }
									</SelectItem>
								) ) }
							</SelectContent>
						</Select>
					</Field>
				) }
				{ channels.length > 0 && (
					<Field>
						<FieldLabel htmlFor={ `${ id }-channels` }>{ __( 'Channel' ) }</FieldLabel>
						<Select
							items={ channelOptions }
							value={ channel }
							disabled={ sending }
							onValueChange={ ( next ) => next && setChannel( next ) }
						>
							<SelectTrigger id={ `${ id }-channels` } fullWidth>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{ channelOptions.map( ( { value, label } ) => (
									<SelectItem key={ value } value={ value }>
										{ label }
									</SelectItem>
								) ) }
							</SelectContent>
						</Select>
					</Field>
				) }
				{ isNew && (
					<Field>
						<FieldLabel htmlFor={ `${ id }-channel` }>{ __( 'New channel name' ) }</FieldLabel>
						<Input
							id={ `${ id }-channel` }
							value={ channelName }
							maxLength={ 255 }
							disabled={ sending }
							ref={ channelInput }
							aria-invalid={ nameError || undefined }
							aria-describedby={ nameError ? `${ id }-channel-error` : undefined }
							onChange={ ( event ) => setChannelName( event.target.value ) }
						/>
						{ nameError && (
							<FieldError id={ `${ id }-channel-error` }>
								{ __( 'Enter a channel name' ) }
							</FieldError>
						) }
					</Field>
				) }
				<Field
					role="group"
					aria-labelledby={ `${ id }-bots` }
					aria-describedby={ botsError ? `${ id }-bots-error` : undefined }
				>
					<FieldTitle id={ `${ id }-bots` }>{ __( 'Bots they can chat with' ) }</FieldTitle>
					{ data.canInviteToAll && (
						<Field orientation="horizontal">
							<Checkbox
								id={ `${ id }-all-bots` }
								checked={ all }
								disabled={ sending }
								aria-describedby={ `${ id }-all-bots-help` }
								onCheckedChange={ setAll }
							/>
							<FieldContent>
								<FieldLabel htmlFor={ `${ id }-all-bots` }>{ __( 'All bots' ) }</FieldLabel>
								<FieldDescription id={ `${ id }-all-bots-help` }>
									{ __( 'Includes bots added later.' ) }
								</FieldDescription>
							</FieldContent>
						</Field>
					) }
					{ agents.map( ( agent ) => (
						<Field key={ agent.id } orientation="horizontal">
							<Checkbox
								id={ `${ id }-bot-${ agent.id }` }
								checked={ all || chosen.includes( agent.id ) }
								disabled={ sending || all }
								onCheckedChange={ ( checked ) =>
									setChosen( ( current ) =>
										checked
											? [ ...current, agent.id ]
											: current.filter( ( value ) => value !== agent.id )
									)
								}
							/>
							<FieldContent>
								<FieldLabel htmlFor={ `${ id }-bot-${ agent.id }` }>{ agent.name }</FieldLabel>
							</FieldContent>
						</Field>
					) ) }
					{ botsError && (
						<FieldError id={ `${ id }-bots-error` }>{ __( 'Choose at least one bot' ) }</FieldError>
					) }
				</Field>
			</FieldGroup>
			{ create.error && (
				<Alert variant="destructive">
					<AlertTitle>{ __( 'Couldn’t create invite' ) }</AlertTitle>
					<AlertDescription>{ create.error.message }</AlertDescription>
				</Alert>
			) }
			<DialogFooter>
				<DialogClose render={ <Button variant="outline" disabled={ sending } /> }>
					{ __( 'Cancel' ) }
				</DialogClose>
				<Button variant="accent" type="submit" loadingMode="replace" loading={ sending }>
					{ address ? __( 'Send invite' ) : __( 'Create link' ) }
				</Button>
			</DialogFooter>
		</form>
	);
}

function describeInvite( invite: SiteInvite, sent: boolean ) {
	if ( ! invite.email ) {
		return __( 'Anyone with this link can join until it expires or you cancel it.' );
	}
	return sprintf(
		sent
			? /* translators: %s: email address. */
			  __( 'Invite sent to %s. You can share the link too.' )
			: /* translators: %s: email address. */
			  __( 'Your site couldn’t send the email. Share this link with %s.' ),
		invite.email
	);
}

// The site gives the link only once, so it's shown for an emailed invite too.
function CreatedInvite( {
	created: { invite, url, email_sent: sent },
	onAnother,
}: {
	created: CreatedSiteInvite;
	onAnother: () => void;
} ) {
	return (
		<>
			<Alert variant={ invite.email && ! sent ? 'warning' : 'success' }>
				<AlertTitle>{ __( 'Invite ready' ) }</AlertTitle>
				<AlertDescription>{ describeInvite( invite, sent ) }</AlertDescription>
			</Alert>
			<InputGroup>
				<InputGroupInput readOnly value={ url } aria-label={ __( 'Invite link' ) } />
				<InputGroupAddon align="inline-end">
					<CopyButton text={ url } label={ __( 'Copy link' ) } />
				</InputGroupAddon>
			</InputGroup>
			<DialogFooter>
				<Button variant="outline" onClick={ onAnother }>
					{ __( 'Invite someone else' ) }
				</Button>
				<DialogClose render={ <Button /> }>{ __( 'Done' ) }</DialogClose>
			</DialogFooter>
		</>
	);
}

function OpenInvites( { data, cancel }: { data: SiteInvites; cancel: Invites[ 'cancel' ] } ) {
	if ( ! data.invites.length ) return null;
	const describe = ( invite: SiteInvite ) =>
		[
			data.channels.find( ( { id } ) => id === invite.channel_id )?.name,
			...invite.agents.map( ( slug ) =>
				slug === ALL_SITE_AGENTS
					? __( 'All bots' )
					: data.agents.find( ( agent ) => agent.id === slug )?.name ?? slug
			),
			sprintf(
				/* translators: %s: date. */ __( 'Expires %s' ),
				new Date( `${ invite.expires_gmt.replace( ' ', 'T' ) }Z` ).toLocaleDateString()
			),
		]
			.filter( Boolean )
			.join( ' · ' );
	return (
		<section aria-label={ __( 'Open invites' ) } className={ styles.open }>
			<h3>{ __( 'Open invites' ) }</h3>
			<ul>
				{ data.invites.map( ( invite ) => {
					const name = invite.email || __( 'Link anyone can use' );
					return (
						<li key={ invite.id }>
							<div>
								<span>{ name }</span>
								<span className={ styles.details }>{ describe( invite ) }</span>
							</div>
							<Button
								variant="outline"
								aria-label={ sprintf(
									/* translators: %s: email address, or "Link anyone can use". */
									__( 'Cancel invite: %s' ),
									name
								) }
								loading={ cancel.isPending && cancel.variables === invite.id }
								disabled={ cancel.isPending }
								onClick={ () => cancel.mutate( invite.id ) }
							>
								{ __( 'Cancel invite' ) }
							</Button>
						</li>
					);
				} ) }
			</ul>
			{ cancel.error && (
				<Alert variant="destructive">
					<AlertTitle>{ __( 'Couldn’t cancel invite' ) }</AlertTitle>
					<AlertDescription>{ cancel.error.message }</AlertDescription>
				</Alert>
			) }
		</section>
	);
}
