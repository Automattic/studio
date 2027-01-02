import { stripIpcErrorPrefix } from '@studio/common/lib/error-formatting';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	CollapsiblePanel,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldError,
	FieldDescription,
	FieldGroup,
	FieldLabel,
	Input,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Textarea,
} from '@studio/ds';
import { ChevronDownIcon, ChevronRightIcon } from '@studio/ds/icons';
import { CHANNEL_INSTRUCTIONS_MAX_LENGTH } from '@studio/common/sites/channel-instructions';
import { normalizeChannelSiteUrl } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useLiveSites } from '@/data/queries/use-live-sites';
import {
	useHasChannelInstructions,
	useOpenChannel,
	useSaveChannel,
	useSiteBotReplyDefault,
} from '@/data/queries/use-site-conversations';
import { getRemoteSiteName } from '@/data/remote-site-name';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteChannel, SiteChannelSettings } from '@studio/providers';

export function ChannelDialog( {
	site,
	channel,
	returnFocus,
	onClose,
	onCreated,
	local,
}: {
	returnFocus: RefObject< HTMLButtonElement | null >;
	onClose: () => void;
} & (
	| {
			site: SiteDetails;
			channel?: SiteChannel;
			onCreated?: ( site: SiteDetails, id: string ) => void;
			local?: never;
	  }
	| {
			local: {
				name?: string;
				instructions?: string;
				setup?: boolean;
				save: ( settings: { name: string; instructions: string } ) => Promise< void >;
			};
			site?: never;
			channel?: never;
			onCreated?: never;
	  }
) ) {
	const { data: liveSites } = useLiveSites();
	const [ original ] = useState< SiteChannelSettings >( () => ( {
		name: local?.name ?? channel?.name ?? '',
		visibility: channel?.visibility ?? 'members',
		botReplies: channel?.botReplies ?? null,
		siteUrl: normalizeChannelSiteUrl( channel?.siteUrl ) ?? channel?.siteUrl ?? null,
		instructions: local?.instructions ?? channel?.instructions ?? '',
	} ) );
	const [ values, setValues ] = useState< SiteChannelSettings >( () => ( {
		...original,
		siteUrl: channel ? original.siteUrl : normalizeChannelSiteUrl( site?.url ) ?? null,
	} ) );
	const [ more, setMore ] = useState( false );
	const [ invalidName, setInvalidName ] = useState( false );
	const [ error, setError ] = useState< string >();
	const [ pending, setPending ] = useState( false );
	const [ created, setCreated ] = useState< SiteChannel >();
	const busy = useRef( false );
	const closed = useRef( false );
	useEffect( () => {
		closed.current = false;
		return () => {
			closed.current = true;
		};
	}, [] );
	const nameInput = useRef< HTMLInputElement >( null );
	const id = useId();
	const save = useSaveChannel();
	const open = useOpenChannel();
	const siteHasInstructions = useHasChannelInstructions( site );
	const hasInstructions =
		!! local || ( channel ? channel.instructions !== undefined : siteHasInstructions );
	const linkedSites = new Map< string, string >( [ [ 'none', __( 'No site' ) ] ] );
	for ( const row of liveSites ) {
		const url = normalizeChannelSiteUrl( row.url );
		if ( url && ! linkedSites.has( url ) ) {
			linkedSites.set( url, getRemoteSiteName( row.liveRemote!.site ) );
		}
	}
	if ( channel?.siteUrl && original.siteUrl && ! linkedSites.has( original.siteUrl ) ) {
		linkedSites.set( original.siteUrl, channel.siteUrl );
	}
	const editing = !! channel || local?.name !== undefined;
	const failureTitle = editing
		? __( 'Couldn’t save channel settings' )
		: created
		? __( 'Couldn’t open the channel' )
		: __( 'Couldn’t create the channel' );
	const submit = async ( event: FormEvent ) => {
		event.preventDefault();
		if ( busy.current ) return;
		const name = values.name.trim();
		if ( ! name ) {
			setInvalidName( true );
			nameInput.current?.focus();
			return;
		}
		const instructions = values.instructions?.trim() ? values.instructions : '';
		const changes = {
			...( ( ! channel || name !== original.name.trim() ) && { name } ),
			...( values.visibility !== original.visibility && { visibility: values.visibility } ),
			...( values.botReplies !== original.botReplies && { botReplies: values.botReplies } ),
			...( values.siteUrl !== original.siteUrl && { siteUrl: values.siteUrl } ),
			...( instructions !== original.instructions && { instructions } ),
		};
		busy.current = true;
		setPending( true );
		setError( undefined );
		let saved = created;
		try {
			if ( local ) await local.save( { name, instructions } );
			else if ( ! saved && Object.keys( changes ).length ) {
				saved = await save( site, changes, channel?.id );
			}
			if ( ! local && ! channel && saved ) {
				setCreated( saved );
				const main = await open( site, saved );
				if ( ! closed.current ) onCreated?.( site, main );
			}
			if ( ! closed.current ) onClose();
		} catch ( cause ) {
			const description = stripIpcErrorPrefix( errorMessage( cause ) );
			if ( closed.current ) {
				toast.error( ! channel && saved ? __( 'Couldn’t open the channel' ) : failureTitle, {
					description,
				} );
			} else {
				setError( description );
			}
		} finally {
			busy.current = false;
			setPending( false );
		}
	};
	const disabled = pending || !! created;
	return (
		<Dialog
			open
			onOpenChange={ ( next ) => {
				if ( ! next && ( ! local || ! busy.current ) ) onClose();
			} }
		>
			<DialogContent layout="compact" initialFocus={ nameInput } finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>{ editing ? __( 'Channel settings' ) : __( 'New channel' ) }</DialogTitle>
					<DialogDescription>
						{ editing
							? __( 'Change the channel’s name and settings.' )
							: local
							? __( 'Create a channel for you and your bots.' )
							: __( 'Create a channel for people and bots on your site.' ) }
					</DialogDescription>
				</DialogHeader>
				<form className={ styles.channelForm } onSubmit={ submit }>
					<FieldGroup>
						<Field>
							<FieldLabel htmlFor={ `${ id }-name` }>{ __( 'Channel name' ) }</FieldLabel>
							<Input
								id={ `${ id }-name` }
								ref={ nameInput }
								value={ values.name }
								onFocus={ editing ? ( event ) => event.currentTarget.select() : undefined }
								maxLength={ 255 }
								disabled={ disabled }
								aria-required="true"
								aria-invalid={ invalidName || undefined }
								aria-describedby={ invalidName ? `${ id }-error` : undefined }
								onChange={ ( event ) => {
									setInvalidName( false );
									setValues( { ...values, name: event.target.value } );
								} }
							/>
							{ invalidName && (
								<FieldError id={ `${ id }-error` }>{ __( 'Enter a channel name' ) }</FieldError>
							) }
						</Field>
						{ hasInstructions && (
							<Field>
								<FieldLabel htmlFor={ `${ id }-instructions` }>
									{ __( 'Instructions for bots' ) }
								</FieldLabel>
								<Textarea
									id={ `${ id }-instructions` }
									rows={ 4 }
									maxLength={ CHANNEL_INSTRUCTIONS_MAX_LENGTH }
									placeholder={ __( 'Keep answers short, and write them in French.' ) }
									value={ values.instructions }
									disabled={ disabled }
									aria-describedby={ `${ id }-instructions-help` }
									onChange={ ( event ) =>
										setValues( { ...values, instructions: event.target.value } )
									}
								/>
								<FieldDescription id={ `${ id }-instructions-help` }>
									{ __( 'Every bot follows these in this channel and its threads.' ) }
								</FieldDescription>
							</Field>
						) }
						{ ! local && ! channel && (
							<Button
								variant="ghost"
								className={ styles.channelOptions }
								type="button"
								aria-expanded={ more }
								aria-controls={ more ? `${ id }-options` : undefined }
								onClick={ () => setMore( ! more ) }
							>
								{ more ? (
									<ChevronDownIcon data-icon="inline-start" />
								) : (
									<ChevronRightIcon data-icon="inline-start" />
								) }
								{ __( 'More options' ) }
							</Button>
						) }
						{ ! local && (
							<CollapsiblePanel open={ more || !! channel } id={ `${ id }-options` }>
								<FieldGroup>
									{ ( ! channel || channel.siteUrl !== undefined ) && (
										<ChannelSelect
											id={ `${ id }-linked-site` }
											label={ __( 'Linked site' ) }
											items={ Array.from( linkedSites, ( [ value, label ] ) => ( {
												value,
												label,
											} ) ) }
											value={ values.siteUrl ?? 'none' }
											disabled={ disabled }
											onChange={ ( value ) =>
												setValues( { ...values, siteUrl: value === 'none' ? null : value } )
											}
										/>
									) }
									<ChannelSelect
										id={ `${ id }-access` }
										label={ __( 'Who can see this channel' ) }
										value={ values.visibility }
										disabled={ disabled }
										items={ [
											{ value: 'members', label: __( 'Channel members' ) },
											{ value: 'site', label: __( 'Anyone who can read the site' ) },
										] }
										onChange={ ( visibility: SiteChannelSettings[ 'visibility' ] ) =>
											setValues( { ...values, visibility } )
										}
									/>
									{ ! channel && (
										<BotRepliesField
											site={ site }
											value={ values.botReplies }
											disabled={ disabled }
											onChange={ ( botReplies ) => setValues( { ...values, botReplies } ) }
										/>
									) }
								</FieldGroup>
							</CollapsiblePanel>
						) }
						{ local?.setup && pending && (
							<FieldDescription role="status">
								{ __( 'Getting your bots ready. This can take a minute.' ) }
							</FieldDescription>
						) }
						{ error && (
							<Alert variant="destructive">
								<AlertTitle>{ failureTitle }</AlertTitle>
								<AlertDescription>{ error }</AlertDescription>
							</Alert>
						) }
					</FieldGroup>
					<DialogFooter>
						<DialogClose render={ <Button variant="outline" disabled={ pending } /> }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button type="submit" variant="accent" loading={ pending }>
							{ editing ? __( 'Save' ) : created ? __( 'Open channel' ) : __( 'Create channel' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

export function BotRepliesField( {
	site,
	channel,
	value,
	disabled,
	onChange,
}: {
	site?: SiteDetails;
	channel?: SiteChannel;
	value: SiteChannelSettings[ 'botReplies' ];
	disabled: boolean;
	onChange: ( value: SiteChannelSettings[ 'botReplies' ] ) => void;
} ) {
	const id = useId();
	const defaultReply = useSiteBotReplyDefault( site, channel );
	const replyLabels = {
		'per-message': __( 'In a new thread' ),
		none: __( 'In the channel' ),
		'existing-only': __( 'Only in threads people start' ),
	};
	const defaultLabel = defaultReply
		? sprintf(
				channel?.parentId
					? /* translators: %s: where bots answer by default. */ __(
							'Parent channel’s default (%s)'
					  )
					: /* translators: %s: where bots answer by default. */ __( 'Site default (%s)' ),
				replyLabels[ defaultReply ]
		  )
		: channel?.parentId
		? __( 'Parent channel’s default' )
		: __( 'Site default' );
	return (
		<ChannelSelect
			id={ id }
			label={ __( 'Where bots answer' ) }
			value={ value ?? 'default' }
			disabled={ disabled }
			items={ [
				{ value: 'default', label: defaultLabel },
				...Object.entries( replyLabels ).map( ( [ value, label ] ) => ( { value, label } ) ),
			] }
			onChange={ ( next ) =>
				onChange( next === 'default' ? null : ( next as keyof typeof replyLabels ) )
			}
		/>
	);
}

function ChannelSelect< T extends string >( {
	id,
	label,
	items,
	value,
	disabled,
	onChange,
}: {
	id: string;
	label: string;
	items: { value: T; label: string }[];
	value: T;
	disabled: boolean;
	onChange: ( value: T ) => void;
} ) {
	return (
		<Field>
			<FieldLabel htmlFor={ id }>{ label }</FieldLabel>
			<Select
				items={ items }
				value={ value }
				disabled={ disabled }
				onValueChange={ ( next ) => {
					if ( next ) onChange( next );
				} }
			>
				<SelectTrigger id={ id } fullWidth>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{ items.map( ( item ) => (
						<SelectItem key={ item.value } value={ item.value }>
							{ item.label }
						</SelectItem>
					) ) }
				</SelectContent>
			</Select>
		</Field>
	);
}
