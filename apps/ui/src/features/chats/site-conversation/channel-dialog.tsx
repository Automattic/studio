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
} from '@studio/ds';
import { ChevronDownIcon, ChevronRightIcon } from '@studio/ds/icons';
import { normalizeChannelSiteUrl } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useLiveSites } from '@/data/queries/use-live-sites';
import {
	useOpenChannel,
	useSaveChannel,
	useSiteBotReplyDefault,
} from '@/data/queries/use-site-conversations';
import { getRemoteSiteName } from '@/data/remote-site-name';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteChannel, SiteChannelSettings } from '@studio/providers';

export function ChannelDialog( {
	sites,
	channel,
	returnFocus,
	onClose,
	onCreated,
	local,
}: {
	sites: SiteDetails[];
	local?: { name?: string; setup?: boolean; save: ( name: string ) => Promise< void > };
	channel?: SiteChannel;
	returnFocus: RefObject< HTMLButtonElement | null >;
	onClose: () => void;
	onCreated?: ( site: SiteDetails, id: string ) => void;
} ) {
	const [ siteId, setSiteId ] = useState( sites[ 0 ]?.id );
	const site = sites.find( ( row ) => row.id === siteId ) ?? sites[ 0 ];
	const { data: liveSites } = useLiveSites();
	const [ original ] = useState< SiteChannelSettings >( () => ( {
		name: local?.name ?? channel?.name ?? '',
		visibility: channel?.visibility ?? 'members',
		botReplies: channel?.botReplies ?? null,
		siteUrl: normalizeChannelSiteUrl( channel?.siteUrl ) ?? channel?.siteUrl ?? null,
	} ) );
	const [ values, setValues ] = useState( original );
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
	const defaultReply = useSiteBotReplyDefault( site, channel );
	const replyLabels = {
		'per-message': __( 'In a new thread' ),
		none: __( 'In the channel' ),
		'existing-only': __( 'Only in threads people start' ),
	};
	const replyOptions = [
		{
			value: 'default',
			label: defaultReply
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
				: __( 'Site default' ),
		},
		...Object.entries( replyLabels ).map( ( [ value, label ] ) => ( { value, label } ) ),
	];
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
		const changes = {
			...( ( ! channel || name !== original.name.trim() ) && { name } ),
			...( values.visibility !== original.visibility && { visibility: values.visibility } ),
			...( values.botReplies !== original.botReplies && { botReplies: values.botReplies } ),
			...( values.siteUrl !== original.siteUrl && { siteUrl: values.siteUrl } ),
		};
		busy.current = true;
		setPending( true );
		setError( undefined );
		let saved = created;
		try {
			if ( local ) await local.save( name );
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
					<DialogTitle>
						{ local && editing
							? __( 'Rename channel' )
							: channel
							? __( 'Channel settings' )
							: __( 'New channel' ) }
					</DialogTitle>
					<DialogDescription>
						{ local
							? editing
								? __( 'Change the channel’s name.' )
								: __( 'Create a channel for you and your bots.' )
							: channel
							? __( 'Change the channel’s name and settings.' )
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
						{ sites.length > 1 && (
							<ChannelSelect
								id={ `${ id }-site` }
								label={ __( 'Organization' ) }
								items={ sites.map( ( row ) => ( {
									value: row.id,
									label: getRemoteSiteName( row.liveRemote!.site ),
								} ) ) }
								value={ site.id }
								disabled={ disabled }
								onChange={ setSiteId }
							/>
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
									<ChannelSelect
										id={ `${ id }-replies` }
										label={ __( 'Where bots answer' ) }
										value={ values.botReplies ?? 'default' }
										disabled={ disabled }
										items={ replyOptions }
										onChange={ ( value ) =>
											setValues( {
												...values,
												botReplies:
													value === 'default'
														? null
														: ( value as SiteChannelSettings[ 'botReplies' ] ),
											} )
										}
									/>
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
