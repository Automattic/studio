import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	Checkbox,
	DialogDescription,
	DialogFooter,
	Input,
	Spinner,
} from '@studio/ds';
import { useMutation } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { memberKey, useSiteOrganizationMembers } from '@/data/queries/use-site-members';
import { MemberName } from '../member-name';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteMember } from '@studio/providers';

type BotAccessFailure = { member: SiteMember; bots: SiteMember[] };

export interface ManageMembers {
	site: SiteDetails;
	/** Changes who is in one thread, rather than in its channel. */
	thread: boolean;
	onAdd: (
		members: SiteMember[],
		bots: SiteMember[]
	) => Promise< {
		failed: { member: SiteMember; error: unknown }[];
		denied: BotAccessFailure[];
	} >;
	onRemove: ( member: SiteMember ) => Promise< unknown >;
	canRemove: ( member: SiteMember ) => boolean;
}

const failedTitle = ( failed: { member: SiteMember }[] ) =>
	sprintf(
		/* translators: %s: names of people and bots, separated by commas. */
		__( 'Couldn’t add %s' ),
		failed.map( ( { member } ) => member.name ).join( ', ' )
	);

const deniedText = ( { member, bots }: BotAccessFailure ) =>
	sprintf(
		/* translators: %1$s: person’s name. %2$s: bot names, separated by commas. */
		__( '%1$s still can’t talk to: %2$s.' ),
		member.name,
		bots.map( ( bot ) => bot.name ).join( ', ' )
	);

export function AddMembers( {
	manage: { site, thread, onAdd },
	showBotAccess,
	members,
	onDone,
}: {
	manage: ManageMembers;
	showBotAccess: boolean;
	members: SiteMember[];
	onDone: () => void;
} ) {
	const roster = useSiteOrganizationMembers( site );
	const [ search, setSearch ] = useState( '' );
	const [ chosen, setChosen ] = useState< string[] >( [] );
	const present = new Set( members.map( memberKey ) );
	const candidates = ( roster.data?.members ?? [] )
		.filter( ( member ) => ! present.has( memberKey( member ) ) )
		.sort( ( a, b ) => a.name.localeCompare( b.name ) );
	const query = search.trim().toLocaleLowerCase();
	const shown = candidates.filter( ( { name } ) => name.toLocaleLowerCase().includes( query ) );
	const selected = candidates.filter( ( member ) => chosen.includes( memberKey( member ) ) );
	const bots = members.filter( ( member ) => member.type === 'bot' );
	// The roster signals support, not who can manage a bot. The site checks that on grant.
	const offerAccess =
		showBotAccess &&
		bots.some( ( bot ) => bot.canChat !== undefined ) &&
		selected.some( ( member ) => member.type === 'person' );
	const [ grantAccess, setGrantAccess ] = useState( false );
	const botNamesId = useId();
	const [ denied, setDenied ] = useState< BotAccessFailure[] >( [] );
	const closed = useRef( false );
	useEffect( () => {
		closed.current = false;
		return () => {
			closed.current = true;
		};
	}, [] );
	const add = useMutation( {
		mutationFn: ( { added, grant }: { added: SiteMember[]; grant: SiteMember[] } ) =>
			onAdd( added, grant ),
		onSuccess: ( result ) => {
			if ( closed.current ) {
				if ( result.failed.length ) {
					toast.error( failedTitle( result.failed ), {
						description: errorMessage( result.failed[ 0 ].error ),
					} );
				}
				if ( result.denied.length ) {
					toast.warning( __( 'Added without full bot access' ), {
						description: result.denied.map( deniedText ).join( ' ' ),
					} );
				}
				return;
			}
			if ( result.denied.length ) setDenied( ( previous ) => [ ...previous, ...result.denied ] );
			setChosen( result.failed.map( ( { member } ) => memberKey( member ) ) );
			if ( ! result.failed.some( ( { member } ) => member.type === 'person' ) ) {
				setGrantAccess( false );
			}
			if ( ! result.failed.length && ! result.denied.length && ! denied.length ) onDone();
		},
	} );
	const failed = add.data?.failed ?? [];
	const submit = ( event: FormEvent ) => {
		event.preventDefault();
		if ( selected.length && ! add.isPending ) {
			add.mutate( { added: selected, grant: offerAccess && grantAccess ? bots : [] } );
		}
	};
	return (
		<form className={ styles.members } onSubmit={ submit }>
			<DialogDescription>
				{ thread
					? __( 'They’ll see this thread, and nothing else in the channel.' )
					: __( 'They’ll see this channel and all its threads.' ) }
			</DialogDescription>
			{ roster.isPending ? (
				<p role="status" className={ styles.loading }>
					<Spinner />
					{ __( 'Loading people and bots…' ) }
				</p>
			) : roster.error ? (
				<Alert variant="destructive">
					<AlertTitle>{ __( 'Couldn’t load people and bots' ) }</AlertTitle>
					<AlertDescription>{ errorMessage( roster.error ) }</AlertDescription>
				</Alert>
			) : ! candidates.length ? (
				<p className={ styles.details }>{ __( 'Everyone on this site is already here.' ) }</p>
			) : (
				<>
					<Input
						type="search"
						autoFocus
						aria-label={ __( 'Search people and bots' ) }
						placeholder={ __( 'Search people and bots' ) }
						value={ search }
						onChange={ ( event ) => setSearch( event.target.value ) }
					/>
					<div className={ styles.candidates } role="group" aria-label={ __( 'People and bots' ) }>
						{ shown.map( ( member ) => {
							const key = memberKey( member );
							return (
								<label key={ key }>
									<Checkbox
										checked={ chosen.includes( key ) }
										disabled={ add.isPending }
										onCheckedChange={ ( checked ) => {
											setChosen(
												checked ? [ ...chosen, key ] : chosen.filter( ( other ) => other !== key )
											);
											if (
												! checked &&
												member.type === 'person' &&
												! selected.some(
													( other ) => other.type === 'person' && other.id !== member.id
												)
											)
												setGrantAccess( false );
										} }
									/>
									<span className={ styles.name }>
										<MemberName member={ member } />
									</span>
								</label>
							);
						} ) }
						{ ! shown.length && (
							<p role="status" className={ styles.details }>
								{ __( 'Nobody matches your search.' ) }
							</p>
						) }
					</div>
				</>
			) }
			{ offerAccess && (
				<div className={ styles.candidates }>
					<label>
						<Checkbox
							checked={ grantAccess }
							disabled={ add.isPending }
							onCheckedChange={ setGrantAccess }
							aria-describedby={ botNamesId }
						/>
						{ __( 'Let them talk to the bots here' ) }
					</label>
					<p className={ styles.details } id={ botNamesId }>
						{ sprintf(
							/* translators: %s: bot names, separated by commas. */
							__( 'Access on this site: %s' ),
							bots.map( ( bot ) => bot.name ).join( ', ' )
						) }
					</p>
				</div>
			) }
			{ denied.length > 0 && (
				<Alert variant="warning">
					<AlertTitle>{ __( 'Added without full bot access' ) }</AlertTitle>
					<AlertDescription>
						{ denied.map( ( failure ) => (
							<p key={ failure.member.id }>{ deniedText( failure ) }</p>
						) ) }
					</AlertDescription>
				</Alert>
			) }
			{ failed.length > 0 && (
				<Alert variant="destructive">
					<AlertTitle>{ failedTitle( failed ) }</AlertTitle>
					<AlertDescription>{ errorMessage( failed[ 0 ].error ) }</AlertDescription>
				</Alert>
			) }
			<DialogFooter>
				<Button variant="outline" disabled={ add.isPending } onClick={ onDone }>
					{ denied.length && ! selected.length ? __( 'Done' ) : __( 'Cancel' ) }
				</Button>
				<Button
					variant="accent"
					type="submit"
					loadingMode="replace"
					loading={ add.isPending }
					disabled={ ! selected.length }
				>
					{ __( 'Add' ) }
				</Button>
			</DialogFooter>
		</form>
	);
}
