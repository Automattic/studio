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
import { useId, useState, type FormEvent } from 'react';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useSiteInvites } from '@/data/queries/use-site-invites';
import { CopyButton } from '@/features/clipboard';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { CreatedSiteInvite, SiteInvite, SiteInvites } from '@studio/providers';

const NEW_CHANNEL = 'new';

// Invites people to a live site's channel and the bots there, by email or, where the site has them,
// by a link anyone can use.
export function SiteInvitesDialog( { site, onClose }: { site: SiteDetails; onClose: () => void } ) {
	const { invites, create, cancel } = useSiteInvites( site );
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
	const { agents, channels, emailOnly } = data;
	const id = useId();
	const [ email, setEmail ] = useState( '' );
	const [ access, setAccess ] = useState( 'chat' );
	const [ channel, setChannel ] = useState( String( channels[ 0 ]?.id ?? NEW_CHANNEL ) );
	const [ channelName, setChannelName ] = useState< string >( () => __( 'Team' ) );
	const [ chosen, setChosen ] = useState( agents.length === 1 ? [ agents[ 0 ].id ] : [] );
	const [ all, setAll ] = useState( false );
	const address = email.trim();
	const isNew = channel === NEW_CHANNEL;
	const sending = create.isPending;
	const accessOptions = [
		{ value: 'chat', label: __( 'Can chat' ) },
		{ value: 'edit', label: __( 'Can also edit the site' ) },
	];
	const channelOptions = [
		...channels.map( ( { id: value, name } ) => ( { value: String( value ), label: name } ) ),
		{ value: NEW_CHANNEL, label: __( 'New channel' ) },
	];
	let emailHelp: string = __( 'Leave empty for a link anyone can use for 7 days.' );
	if ( emailOnly ) {
		emailHelp = __(
			'They accept within 7 days, with a WordPress.com account that uses this address.'
		);
	} else if ( address ) {
		emailHelp = __( 'The invite works once, for this address, within 7 days.' );
	}
	const submit = ( event: FormEvent ) => {
		event.preventDefault();
		if ( sending ) return;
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
					<FieldLabel htmlFor={ `${ id }-email` }>
						{ emailOnly ? __( 'Email' ) : __( 'Email (optional)' ) }
					</FieldLabel>
					<Input
						id={ `${ id }-email` }
						type="email"
						required={ emailOnly }
						value={ email }
						disabled={ sending }
						aria-describedby={ `${ id }-email-help` }
						onChange={ ( event ) => setEmail( event.target.value ) }
					/>
					<FieldDescription id={ `${ id }-email-help` }>{ emailHelp }</FieldDescription>
				</Field>
				{ ( address || emailOnly ) && (
					<Field>
						<FieldLabel>{ __( 'Access' ) }</FieldLabel>
						<Select
							items={ accessOptions }
							value={ access }
							disabled={ sending }
							onValueChange={ ( next ) => next && setAccess( next ) }
						>
							<SelectTrigger fullWidth aria-label={ __( 'Access' ) }>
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
						<FieldLabel>{ __( 'Channel' ) }</FieldLabel>
						<Select
							items={ channelOptions }
							value={ channel }
							disabled={ sending }
							onValueChange={ ( next ) => next && setChannel( next ) }
						>
							<SelectTrigger fullWidth aria-label={ __( 'Channel' ) }>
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
							onChange={ ( event ) => setChannelName( event.target.value ) }
						/>
					</Field>
				) }
				<Field role="group" aria-labelledby={ `${ id }-bots` }>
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
				</Field>
			</FieldGroup>
			{ create.error && (
				<Alert variant="destructive">
					<AlertTitle>{ __( 'Couldn’t create invite' ) }</AlertTitle>
					<AlertDescription>{ create.error.message }</AlertDescription>
				</Alert>
			) }
			<DialogFooter>
				<DialogClose render={ <Button variant="outline" /> }>{ __( 'Cancel' ) }</DialogClose>
				<Button
					variant="accent"
					type="submit"
					loadingMode="replace"
					loading={ sending }
					disabled={ ( ! all && ! chosen.length ) || ( isNew && ! channelName.trim() ) }
				>
					{ address || emailOnly ? __( 'Send invite' ) : __( 'Create link' ) }
				</Button>
			</DialogFooter>
		</form>
	);
}

// The site gives a link only once, so it's shown for an emailed invite too.
function CreatedInvite( {
	created: { invite, url, email_sent: sent },
	onAnother,
}: {
	created: CreatedSiteInvite;
	onAnother: () => void;
} ) {
	let message: string = __( 'Anyone with this link can join until it expires or you cancel it.' );
	if ( ! url ) {
		message = sprintf(
			/* translators: %s: email address. */ __( 'Invite sent to %s.' ),
			invite.email
		);
	} else if ( invite.email && sent ) {
		message = sprintf(
			/* translators: %s: email address. */
			__( 'Invite sent to %s. You can share the link too.' ),
			invite.email
		);
	} else if ( invite.email ) {
		message = sprintf(
			/* translators: %s: email address. */
			__( 'Your site couldn’t send the email. Share this link with %s.' ),
			invite.email
		);
	}
	return (
		<>
			<Alert variant={ invite.email && ! sent ? 'warning' : 'success' }>
				<AlertTitle>{ __( 'Invite ready' ) }</AlertTitle>
				<AlertDescription>{ message }</AlertDescription>
			</Alert>
			{ url && (
				<InputGroup>
					<InputGroupInput readOnly value={ url } aria-label={ __( 'Invite link' ) } />
					<InputGroupAddon align="inline-end">
						<CopyButton text={ url } label={ __( 'Copy link' ) } />
					</InputGroupAddon>
				</InputGroup>
			) }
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
