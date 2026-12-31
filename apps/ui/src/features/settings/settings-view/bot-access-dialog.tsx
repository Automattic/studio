import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Spinner,
} from '@studio/ds';
import { useMutation } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import {
	memberKey,
	useSiteBotAccess,
	useSiteOrganizationMembers,
} from '@/data/queries/use-site-members';
import { MemberName, MemberPicker } from '@/features/chats';
import { ConfirmDialog } from '@/features/dialogs';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteMember } from '@studio/providers';

export function BotAccessDialog( {
	site,
	bot,
	onClose,
	returnFocus,
}: {
	site: SiteDetails;
	bot: { id: string; name: string };
	onClose: () => void;
	returnFocus: RefObject< HTMLButtonElement | null >;
} ) {
	const { access, grant, revoke, refresh } = useSiteBotAccess( site, bot.id );
	const roster = useSiteOrganizationMembers( site );
	const [ adding, setAdding ] = useState< boolean >();
	const [ chosen, setChosen ] = useState< string[] >( [] );
	const [ removing, setRemoving ] = useState< SiteMember >();
	const addButton = useRef< HTMLButtonElement >( null );
	const closed = useRef( false );
	useEffect( () => {
		closed.current = false;
		return () => {
			closed.current = true;
		};
	}, [] );
	const people = new Map(
		( roster.data?.members ?? [] )
			.filter( ( member ) => member.type === 'person' )
			.map( ( member ) => [ member.id, member ] )
	);
	const listed = access.data?.people ?? [];
	const rows = listed
		.map( ( { id, allBots } ) => ( {
			member: people.get( id ) ?? { type: 'person' as const, id, name: __( 'Unknown person' ) },
			allBots,
		} ) )
		.sort( ( a, b ) => a.member.name.localeCompare( b.member.name ) );
	const present = new Set( listed.map( ( { id } ) => id ) );
	const candidates = Array.from( people.values() )
		.filter( ( { id } ) => ! present.has( id ) )
		.sort( ( a, b ) => a.name.localeCompare( b.name ) );
	const selected = candidates.filter( ( person ) => chosen.includes( memberKey( person ) ) );
	const add = useMutation( {
		mutationFn: async ( members: SiteMember[] ) => {
			const failed: { key: string; error: unknown }[] = [];
			for ( const member of members ) {
				try {
					await grant( member.id );
				} catch ( error ) {
					failed.push( { key: memberKey( member ), error } );
				}
			}
			if ( failed.length < members.length ) await refresh();
			return failed;
		},
		onSuccess: ( failed ) => {
			if ( closed.current ) {
				if ( failed.length )
					toast.error( __( 'Couldn’t give access' ), {
						description: errorMessage( failed[ 0 ].error ),
					} );
				return;
			}
			setChosen( failed.map( ( { key } ) => key ) );
			if ( ! failed.length ) setAdding( false );
		},
	} );
	const finishAdding = () => {
		setChosen( [] );
		add.reset();
		setAdding( false );
	};
	const failed = add.data?.[ 0 ];
	const listError = access.error;
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>
						{ adding
							? __( 'Add people' )
							: sprintf(
									/* translators: %s: a bot’s name. */
									__( 'Who can chat with %s' ),
									bot.name
							  ) }
					</DialogTitle>
					<DialogDescription>
						{ __( 'Site admins can always chat with this bot.' ) }
					</DialogDescription>
				</DialogHeader>
				{ listError && (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t load who can chat' ) }</AlertTitle>
						<AlertDescription>{ errorMessage( listError ) }</AlertDescription>
					</Alert>
				) }
				{ access.isPending || ( access.data && roster.isPending ) ? (
					<p role="status" className={ styles.botAccessLoading }>
						<Spinner />
						{ __( 'Loading people…' ) }
					</p>
				) : (
					access.data &&
					( adding ? (
						<form
							className={ styles.providerDialogForm }
							onSubmit={ ( event ) => {
								event.preventDefault();
								if ( selected.length && ! add.isPending && ! listError ) add.mutate( selected );
							} }
						>
							{ candidates.length ? (
								<MemberPicker
									peopleOnly
									candidates={ candidates }
									chosen={ chosen }
									disabled={ add.isPending || !! listError }
									onChoose={ ( member, checked ) => {
										const key = memberKey( member );
										setChosen( ( current ) =>
											checked ? [ ...current, key ] : current.filter( ( other ) => other !== key )
										);
									} }
								/>
							) : (
								<p>{ __( 'No more people to add.' ) }</p>
							) }
							{ failed && (
								<Alert variant="destructive">
									<AlertTitle>{ __( 'Couldn’t give access' ) }</AlertTitle>
									<AlertDescription>{ errorMessage( failed.error ) }</AlertDescription>
								</Alert>
							) }
							<DialogFooter>
								<Button disabled={ add.isPending } onClick={ finishAdding }>
									{ __( 'Cancel' ) }
								</Button>
								<Button
									variant="accent"
									type="submit"
									loadingMode="replace"
									loading={ add.isPending }
									disabled={ ! selected.length || !! listError }
								>
									{ __( 'Add' ) }
								</Button>
							</DialogFooter>
						</form>
					) : (
						<>
							{ rows.length ? (
								<ul className={ styles.botAccessList }>
									{ rows.map( ( { member, allBots } ) => (
										<li key={ member.id }>
											<span className={ styles.botAccessName }>
												<MemberName member={ member } />
											</span>
											{ allBots ? (
												<span className={ styles.botAccessNote }>
													{ __( 'Can chat with every bot' ) }
												</span>
											) : (
												<Button
													disabled={ !! listError }
													aria-label={ sprintf(
														/* translators: %s: a person’s name. */
														__( 'Remove %s' ),
														member.name
													) }
													onClick={ () => setRemoving( member ) }
												>
													{ __( 'Remove' ) }
												</Button>
											) }
										</li>
									) ) }
								</ul>
							) : (
								<p>{ __( 'No one else has access yet.' ) }</p>
							) }
							{ roster.error && (
								<Alert variant="destructive">
									<AlertTitle>{ __( 'Couldn’t load the site’s people' ) }</AlertTitle>
									<AlertDescription>{ errorMessage( roster.error ) }</AlertDescription>
								</Alert>
							) }
							<DialogFooter>
								<Button
									ref={ addButton }
									autoFocus={ adding === false }
									disabled={ !! listError || !! roster.error }
									onClick={ () => setAdding( true ) }
								>
									{ __( 'Add' ) }
								</Button>
							</DialogFooter>
						</>
					) )
				) }
				{ removing && (
					<ConfirmDialog
						open
						title={ sprintf(
							/* translators: %s: a person’s name. */
							__( 'Remove %s?' ),
							removing.name
						) }
						description={ __( 'They’ll lose access to this bot but stay in their channels.' ) }
						confirmLabel={ __( 'Remove' ) }
						returnFocus={ addButton }
						onConfirm={ () => revoke( removing.id ) }
						onClose={ () => setRemoving( undefined ) }
						onBackgroundError={ ( error ) =>
							toast.error( __( 'Couldn’t remove access' ), { description: errorMessage( error ) } )
						}
					/>
				) }
			</DialogContent>
		</Dialog>
	);
}
