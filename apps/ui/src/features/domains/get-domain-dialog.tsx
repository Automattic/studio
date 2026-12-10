import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
	RadioButton,
	Skeleton,
} from '@studio/ds';
import { ExternalLinkIcon, SearchIcon } from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useId, useState, type RefObject } from 'react';
import { useConnector, type DomainCheckout } from '@/data/core';
import { useAddDomainToCart, useDomainSearch } from '@/data/queries/use-domains';
import { pendingComposerDraftSlot } from '@/features/composer';
import styles from './style.module.css';
import type { DomainAvailability } from '@studio/providers';

// The WordPress.com site a domain is for. One it doesn't host, such as a Pressable site, gets the
// domain on its own, pointed at its host afterwards.
export interface DomainSiteTarget {
	remoteSiteId: number;
	hostname: string;
	hostedElsewhere: boolean;
	// The local site whose chat can point the domain at the site.
	localSiteId?: string;
}

// The words a search starts from: the site's name, as a domain would spell it.
function searchFrom( name: string ): string {
	return name
		.replace( /\.(wordpress|wpcomstaging)\.com$/i, '' )
		.replace( /[^\p{L}\p{N}]+/gu, ' ' )
		.trim();
}

function priceLabel( { price, renewalPrice, free }: DomainAvailability ): string {
	if ( free ) {
		return renewalPrice
			? sprintf(
					/* translators: %s: the yearly price after the first year, such as €20. */
					__( 'Free the first year with your plan, then %s a year' ),
					renewalPrice
			  )
			: __( 'Free the first year with your plan' );
	}
	if ( ! price ) {
		return '';
	}
	return renewalPrice && renewalPrice !== price
		? sprintf(
				/* translators: 1: a first-year price, such as €2.10. 2: the yearly price after it. */
				__( '%1$s the first year, then %2$s a year' ),
				price,
				renewalPrice
		  )
		: sprintf( /* translators: %s: a yearly price, such as €13. */ __( '%s a year' ), price );
}

const SKELETON_WIDTHS = [ '45%', '60%', '35%', '50%' ];

function DomainResults( {
	query,
	remoteSiteId,
	selected,
	onSelect,
}: {
	query: string;
	remoteSiteId: number | undefined;
	selected: string | undefined;
	onSelect: ( domain: string ) => void;
} ) {
	const search = useDomainSearch( query, remoteSiteId );
	const name = useId();
	if ( search.isPending ) {
		return (
			<div role="status" aria-label={ __( 'Searching for domains…' ) } className={ styles.results }>
				{ SKELETON_WIDTHS.map( ( width ) => (
					<div key={ width } className={ styles.skeletonRow } aria-hidden="true">
						<Skeleton className={ styles.skeletonText } style={ { width } } />
						<Skeleton className={ styles.skeletonText } style={ { width: '30%' } } />
					</div>
				) ) }
			</div>
		);
	}
	if ( search.isError ) {
		return (
			<div role="alert" className={ styles.state }>
				<p>{ search.error.message || __( 'Couldn’t search for domains.' ) }</p>
				<Button onClick={ () => void search.refetch() }>{ __( 'Try again' ) }</Button>
			</div>
		);
	}
	if ( ! search.data.length ) {
		return (
			<p role="status" className={ styles.state }>
				{ sprintf(
					/* translators: %s: the domain search. */
					__( 'No domains found for “%s”.' ),
					query
				) }
			</p>
		);
	}
	return (
		<div role="radiogroup" aria-label={ __( 'Domains' ) } className={ styles.results }>
			{ search.data.map( ( result ) => {
				const available = result.kinds[ 0 ] === 'register';
				return (
					<RadioButton
						key={ result.domain }
						name={ name }
						className={ styles.result }
						checked={ selected === result.domain }
						disabled={ ! available }
						onChange={ () => onSelect( result.domain ) }
					>
						<span className={ styles.resultDomain }>{ result.domain }</span>
						<span className={ styles.resultPrice } data-free={ result.free || undefined }>
							{ available
								? priceLabel( result )
								: result.kinds.length
								? __( 'Already registered' )
								: __( 'Unavailable' ) }
						</span>
					</RadioButton>
				);
			} ) }
		</div>
	);
}

// What follows the cart: checkout, and for a domain had on its own, pointing it at the site.
function CheckoutStep( {
	checkout,
	site,
	onClose,
}: {
	checkout: DomainCheckout;
	site?: DomainSiteTarget;
	onClose: () => void;
} ) {
	const connector = useConnector();
	const navigate = useNavigate();
	const chatSiteId = checkout.onItsOwn && site ? site.localSiteId : undefined;
	return (
		<>
			<DialogHeader>
				<DialogTitle>{ __( 'Complete your purchase' ) }</DialogTitle>
				<DialogDescription>
					{ chatSiteId && site
						? sprintf(
								/* translators: 1: a domain. 2: the site's address. */
								__(
									'%1$s is in your WordPress.com cart. Once you own it, continue in chat to point it at %2$s.'
								),
								checkout.domain,
								site.hostname
						  )
						: sprintf(
								/* translators: %s: a domain. */
								__( '%s is in your WordPress.com cart. Checkout opened in your browser.' ),
								checkout.domain
						  ) }
				</DialogDescription>
			</DialogHeader>
			<DialogFooter>
				<Button
					variant={ chatSiteId ? 'outline' : 'neutral' }
					onClick={ () => void connector.openExternalUrl( checkout.checkoutUrl ) }
				>
					{ __( 'Open checkout' ) }
					<ExternalLinkIcon data-icon="inline-end" />
				</Button>
				{ chatSiteId && site && (
					<Button
						variant="neutral"
						onClick={ () => {
							pendingComposerDraftSlot.set( {
								draftKey: `site:${ chatSiteId }`,
								text: sprintf(
									/* translators: 1: a domain. 2: the site's address. */
									__( 'Point the domain %1$s at %2$s.' ),
									checkout.domain,
									site.hostname
								),
							} );
							onClose();
							void navigate( { to: '/sites/$siteId/new', params: { siteId: chatSiteId } } );
						} }
					>
						{ __( 'Continue in chat' ) }
					</Button>
				) }
			</DialogFooter>
		</>
	);
}

/**
 * Finds a domain on WordPress.com and adds it to the cart, then opens checkout in the browser,
 * where the user completes the purchase. Without a site, the domain is had on its own.
 */
export function GetDomainDialog( {
	site,
	initialQuery,
	returnFocus,
	onClose,
}: {
	site?: DomainSiteTarget;
	initialQuery?: string;
	returnFocus?: RefObject< HTMLElement | null >;
	onClose: () => void;
} ) {
	const [ draft, setDraft ] = useState( () => searchFrom( initialQuery ?? '' ) );
	const [ query, setQuery ] = useState( draft );
	const [ selected, setSelected ] = useState< string >();
	const [ checkout, setCheckout ] = useState< DomainCheckout >();
	const add = useAddDomainToCart();
	const remoteSiteId = site?.remoteSiteId;

	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" finalFocus={ returnFocus }>
				{ checkout ? (
					<CheckoutStep checkout={ checkout } site={ site } onClose={ onClose } />
				) : (
					<>
						<DialogHeader>
							<DialogTitle>{ __( 'Get a domain' ) }</DialogTitle>
							<DialogDescription>
								{ ! site
									? __( 'Find an address of your own.' )
									: site.hostedElsewhere
									? sprintf(
											/* translators: %s: the site's address. */
											__(
												'%s isn’t hosted by WordPress.com, so the domain is bought on its own and then pointed at the site.'
											),
											site.hostname
									  )
									: sprintf(
											/* translators: %s: the site's address. */
											__( 'Find an address of its own for %s.' ),
											site.hostname
									  ) }{ ' ' }
								{ __( 'You’ll complete your purchase on WordPress.com.' ) }
							</DialogDescription>
						</DialogHeader>
						<div className={ styles.body }>
							<form
								role="search"
								onSubmit={ ( event ) => {
									event.preventDefault();
									setQuery( draft.trim() );
									setSelected( undefined );
									add.reset();
								} }
							>
								<InputGroup>
									<InputGroupAddon>
										<SearchIcon />
									</InputGroupAddon>
									<InputGroupInput
										type="search"
										aria-label={ __( 'Search domains' ) }
										placeholder={ __( 'Search domains' ) }
										value={ draft }
										onChange={ ( event ) => setDraft( event.target.value ) }
									/>
								</InputGroup>
							</form>
							{ query && (
								<DomainResults
									query={ query }
									remoteSiteId={ remoteSiteId }
									selected={ selected }
									onSelect={ ( domain ) => {
										setSelected( domain );
										add.reset();
									} }
								/>
							) }
						</div>
						{ add.error && (
							<p role="alert" className={ styles.error }>
								{ add.error.message || __( 'Couldn’t add the domain to the cart.' ) }
							</p>
						) }
						<DialogFooter>
							<Button onClick={ onClose }>{ __( 'Cancel' ) }</Button>
							<Button
								variant="neutral"
								disabled={ ! selected }
								focusableWhenDisabled
								loading={ add.isPending }
								loadingMode="replace"
								onClick={ () =>
									selected &&
									add.mutate( { domain: selected, remoteSiteId }, { onSuccess: setCheckout } )
								}
							>
								{ __( 'Continue to checkout' ) }
								<ExternalLinkIcon data-icon="inline-end" />
							</Button>
						</DialogFooter>
					</>
				) }
			</DialogContent>
		</Dialog>
	);
}
