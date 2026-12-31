import { stripIpcErrorPrefix } from '@studio/common/lib/error-formatting';
import {
	Alert,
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
	FieldDescription,
	FieldGroup,
	FieldLabel,
	FieldTitle,
	Input,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useUpdateSiteOrganization } from '@/data/queries/use-site-organizations';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { ConfirmDialog } from '@/features/dialogs';
import { siteUrlKey } from './sidebar-organization';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteOrganization } from '@studio/providers';

export function OrganizationDialog( {
	organization,
	homes,
	liveSites,
	returnFocus,
	onClose,
	select,
}: {
	organization?: SiteOrganization & { site: SiteDetails };
	homes: SiteDetails[];
	liveSites: SiteDetails[];
	returnFocus: RefObject< HTMLButtonElement | null >;
	onClose: () => void;
	select: ( id?: string ) => void;
} ) {
	const [ name, setName ] = useState( organization?.name ?? '' );
	const [ homeId, setHomeId ] = useState< string | null >( null );
	// Keep URLs that have no checkbox as part of the draft, too.
	const [ urls, setUrls ] = useState( organization?.sites ?? [] );
	const [ error, setError ] = useState< string >();
	const [ saving, setSaving ] = useState( false );
	const [ deleting, setDeleting ] = useState( false );
	const busy = useRef( false );
	const closed = useRef( false );
	const nameInput = useRef< HTMLInputElement >( null );
	const deleteButton = useRef< HTMLButtonElement >( null );
	const id = useId();
	const update = useUpdateSiteOrganization();
	const home = organization?.site ?? homes.find( ( site ) => site.id === homeId );
	const homeUrl = siteUrlKey( home?.url );
	const sites = new Map< string, SiteDetails >();
	for ( const site of liveSites ) {
		const key = siteUrlKey( site.url );
		if ( key && key !== homeUrl && ! sites.has( key ) ) sites.set( key, site );
	}
	const homeItems = homes.map( ( site ) => ( {
		value: site.id,
		label: getRemoteSiteName( site ),
	} ) );
	const close = () => {
		closed.current = true;
		onClose();
	};
	const submit = async ( event: FormEvent ) => {
		event.preventDefault();
		if ( busy.current || deleting || ! home || ! name.trim() ) return;
		busy.current = true;
		setSaving( true );
		setError( undefined );
		try {
			await update( home, {
				name: name.trim(),
				sites: urls.filter( ( url ) => ! homeUrl || siteUrlKey( url ) !== homeUrl ),
			} );
			if ( ! closed.current ) {
				if ( ! organization ) select( home.id );
				close();
			}
		} catch ( cause ) {
			const message = stripIpcErrorPrefix( errorMessage( cause ) );
			if ( closed.current ) toast.error( message );
			else setError( message );
		} finally {
			busy.current = false;
			setSaving( false );
		}
	};
	return (
		<Dialog open onOpenChange={ ( next ) => ! next && close() }>
			<DialogContent layout="compact" initialFocus={ nameInput } finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>
						{ organization ? __( 'Edit organization' ) : __( 'New organization' ) }
					</DialogTitle>
					<DialogDescription>
						{ organization
							? __( 'Change the organization’s name and sites.' )
							: __( 'Create an organization on one of your live sites.' ) }
					</DialogDescription>
				</DialogHeader>
				<form className={ styles.organizationForm } onSubmit={ submit }>
					<FieldGroup>
						<Field>
							<FieldLabel htmlFor={ `${ id }-name` }>{ __( 'Name' ) }</FieldLabel>
							<Input
								id={ `${ id }-name` }
								ref={ nameInput }
								value={ name }
								required
								disabled={ saving }
								onChange={ ( event ) => setName( event.target.value ) }
							/>
						</Field>
						{ ! organization && (
							<Field>
								<FieldLabel htmlFor={ `${ id }-home` }>{ __( 'Home' ) }</FieldLabel>
								<Select
									items={ homeItems }
									value={ home?.id ?? null }
									disabled={ saving }
									onValueChange={ setHomeId }
								>
									<SelectTrigger
										id={ `${ id }-home` }
										aria-describedby={ `${ id }-home-help` }
										fullWidth
									>
										<SelectValue placeholder={ __( 'Choose a site' ) } />
									</SelectTrigger>
									<SelectContent>
										{ homeItems.map( ( item ) => (
											<SelectItem key={ item.value } value={ item.value }>
												{ item.label }
											</SelectItem>
										) ) }
									</SelectContent>
								</Select>
								<FieldDescription id={ `${ id }-home-help` }>
									{ __( 'The organization’s bots, channels and knowledge are kept on this site.' ) }
								</FieldDescription>
							</Field>
						) }
						<Field aria-labelledby={ `${ id }-sites` } aria-describedby={ `${ id }-sites-help` }>
							<FieldTitle id={ `${ id }-sites` }>{ __( 'Sites' ) }</FieldTitle>
							<FieldDescription id={ `${ id }-sites-help` }>
								{ __( 'Adding a site doesn’t give anyone access to it.' ) }
							</FieldDescription>
							{ Array.from( sites, ( [ key, site ] ) => (
								<Field key={ key } orientation="horizontal">
									<Checkbox
										id={ `${ id }-${ site.id }` }
										disabled={ saving }
										checked={ urls.some( ( url ) => siteUrlKey( url ) === key ) }
										onCheckedChange={ ( checked ) =>
											setUrls( ( current ) =>
												checked
													? [ ...current, site.url! ]
													: current.filter( ( url ) => siteUrlKey( url ) !== key )
											)
										}
									/>
									<FieldLabel htmlFor={ `${ id }-${ site.id }` }>
										{ getRemoteSiteName( site ) }
									</FieldLabel>
								</Field>
							) ) }
						</Field>
						{ error && (
							<Alert variant="destructive">
								<AlertTitle>{ error }</AlertTitle>
							</Alert>
						) }
						{ organization && (
							<div>
								<Button
									ref={ deleteButton }
									type="button"
									variant="outline"
									destructive="always"
									disabled={ saving }
									onClick={ () => setDeleting( true ) }
								>
									{ __( 'Delete organization' ) }
								</Button>
							</div>
						) }
					</FieldGroup>
					<DialogFooter>
						<DialogClose render={ <Button disabled={ saving } /> }>{ __( 'Cancel' ) }</DialogClose>
						<Button
							type="submit"
							variant="accent"
							disabled={ ! name.trim() || ! home }
							loading={ saving }
							loadingMode="replace"
						>
							{ __( 'Save' ) }
						</Button>
					</DialogFooter>
				</form>
				{ deleting && organization && (
					<ConfirmDialog
						open
						title={ __( 'Delete organization?' ) }
						description={ __( 'The sites, bots and conversations stay.' ) }
						confirmLabel={ __( 'Delete' ) }
						returnFocus={ deleteButton }
						onClose={ () => setDeleting( false ) }
						onBackgroundError={ ( cause ) => {
							if ( closed.current ) toast.error( errorMessage( cause ) );
							else setError( errorMessage( cause ) );
						} }
						onConfirm={ async () => {
							busy.current = true;
							setSaving( true );
							setError( undefined );
							try {
								await update( organization.site, null );
								if ( ! closed.current ) {
									select();
									close();
								}
							} catch ( cause ) {
								throw new Error( stripIpcErrorPrefix( errorMessage( cause ) ) );
							} finally {
								busy.current = false;
								setSaving( false );
							}
						} }
					/>
				) }
			</DialogContent>
		</Dialog>
	);
}
