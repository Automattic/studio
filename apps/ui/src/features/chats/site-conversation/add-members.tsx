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
import { useState, type FormEvent } from 'react';
import { errorMessage } from '@/data/app-messages';
import { memberKey, useSiteOrganizationMembers } from '@/data/queries/use-site-members';
import { MemberName } from './member-name';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteMember } from '@studio/providers';

export interface ManageMembers {
	site: SiteDetails;
	/** Changes who is in one thread, rather than in its channel. */
	thread: boolean;
	/** Adds each one it can, and returns those it couldn't. */
	onAdd: ( members: SiteMember[] ) => Promise< { member: SiteMember; error: unknown }[] >;
	onRemove: ( member: SiteMember ) => Promise< unknown >;
	canRemove: ( member: SiteMember ) => boolean;
}

export function AddMembers( {
	manage: { site, thread, onAdd },
	members,
	onDone,
}: {
	manage: ManageMembers;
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
	const add = useMutation( {
		mutationFn: onAdd,
		onSuccess: ( failed ) => ( failed.length ? undefined : onDone() ),
	} );
	const failed = add.data ?? [];
	const submit = ( event: FormEvent ) => {
		event.preventDefault();
		if ( selected.length && ! add.isPending ) add.mutate( selected );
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
										onCheckedChange={ ( checked ) =>
											setChosen(
												checked ? [ ...chosen, key ] : chosen.filter( ( other ) => other !== key )
											)
										}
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
			{ failed.length > 0 && (
				<Alert variant="destructive">
					<AlertTitle>
						{ sprintf(
							/* translators: %s: names of people and bots, separated by commas. */
							__( 'Couldn’t add %s' ),
							failed.map( ( { member } ) => member.name ).join( ', ' )
						) }
					</AlertTitle>
					<AlertDescription>{ errorMessage( failed[ 0 ].error ) }</AlertDescription>
				</Alert>
			) }
			<DialogFooter>
				<Button variant="outline" disabled={ add.isPending } onClick={ onDone }>
					{ __( 'Cancel' ) }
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
