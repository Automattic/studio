import {
	Badge,
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Spinner,
} from '@studio/ds';
import { titleCase } from '@studio/design-md';
import { __, _n, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useFixSiteDesignDrift } from '@/data/queries/use-site-design';
import styles from './style.module.css';
import type { DesignDrift, DesignFix } from '@studio/design-md';

type Direction = DesignFix[ 'to' ];

export function driftLabel( { kind, slug }: DesignDrift ): string {
	switch ( kind ) {
		case 'style-font':
			return (
				{ body: __( 'Body font' ), heading: __( 'Heading font' ), button: __( 'Button font' ) }[
					slug
				] ?? slug
			);
		case 'style-color':
			return (
				{
					background: __( 'Background color' ),
					text: __( 'Text color' ),
					'button-background': __( 'Button background color' ),
					'button-text': __( 'Button text color' ),
				}[ slug ] ?? slug
			);
		case 'color':
			/* translators: %s: palette color name, e.g. "Primary" */
			return sprintf( __( 'Palette · %s' ), titleCase( slug ) );
		case 'font-family':
			/* translators: %s: font family name */
			return sprintf( __( 'Font · %s' ), titleCase( slug ) );
		case 'font-size':
			/* translators: %s: font size name, e.g. "Display" */
			return sprintf( __( 'Font size · %s' ), titleCase( slug ) );
		case 'spacing':
			/* translators: %s: spacing step name, e.g. "md" */
			return sprintf( __( 'Spacing · %s' ), slug );
	}
}

const driftKey = ( entry: DesignDrift ) => `${ entry.kind }:${ entry.slug }`;

const DRIFT_GROUPS = {
	'style-color': 'colors',
	color: 'colors',
	'style-font': 'typography',
	'font-family': 'typography',
	'font-size': 'typography',
	spacing: 'spacing',
} as const satisfies Record< DesignDrift[ 'kind' ], string >;

export type DriftGroup = ( typeof DRIFT_GROUPS )[ DesignDrift[ 'kind' ] ];

export const driftGroup = ( entry: DesignDrift ): DriftGroup => DRIFT_GROUPS[ entry.kind ];

function groups( drift: DesignDrift[] ) {
	const titles: Record< DriftGroup, string > = {
		colors: __( 'Colors' ),
		typography: __( 'Typography' ),
		spacing: __( 'Spacing' ),
	};
	return ( Object.keys( titles ) as DriftGroup[] )
		.map( ( group ) => ( {
			title: titles[ group ],
			entries: drift.filter( ( entry ) => driftGroup( entry ) === group ),
		} ) )
		.filter( ( group ) => group.entries.length );
}

function DriftValue( { kind, value }: { kind: DesignDrift[ 'kind' ]; value?: string } ) {
	if ( value === undefined ) {
		return <span className={ styles.driftMissing }>{ __( 'Not set' ) }</span>;
	}
	return (
		<span className={ styles.driftValue }>
			{ kind === 'color' || kind === 'style-color' ? (
				<span className={ styles.driftSwatch } style={ { backgroundColor: value } } />
			) : null }
			<span className={ styles.driftValueText }>{ value }</span>
		</span>
	);
}

function outcome( choices: Direction[] ): string {
	const toDesign = choices.filter( ( to ) => to === 'design' ).length;
	const toTheme = choices.length - toDesign;
	if ( ! toTheme ) {
		/* translators: %d: number of values */
		return sprintf(
			_n( 'Writes %d value to DESIGN.md.', 'Writes %d values to DESIGN.md.', toDesign ),
			toDesign
		);
	}
	if ( ! toDesign ) {
		/* translators: %d: number of values */
		return sprintf(
			_n( 'Writes %d value to the site.', 'Writes %d values to the site.', toTheme ),
			toTheme
		);
	}
	return sprintf(
		/* translators: 1: number of values written to DESIGN.md, 2: number written to the site */
		__( 'Writes %1$d to DESIGN.md and %2$d to the site.' ),
		toDesign,
		toTheme
	);
}

function DriftReview( {
	siteId,
	drift,
	onDone,
}: {
	siteId: string;
	drift: DesignDrift[];
	onDone: () => void;
} ) {
	const fixDrift = useFixSiteDesignDrift( siteId );
	const initial = ( entry: DesignDrift ): Direction =>
		entry.theme === undefined ? 'theme' : 'design';
	const [ choices, setChoices ] = useState< Record< string, Direction > >( () =>
		Object.fromEntries( drift.map( ( entry ) => [ driftKey( entry ), initial( entry ) ] ) )
	);
	const choose = ( entry: DesignDrift, to: Direction ) =>
		setChoices( ( current ) => ( { ...current, [ driftKey( entry ) ]: to } ) );
	const chooseAll = ( to: Direction ) =>
		setChoices(
			Object.fromEntries(
				drift.map( ( entry ) => [ driftKey( entry ), to === 'design' ? initial( entry ) : to ] )
			)
		);
	const apply = () =>
		fixDrift.mutate(
			drift.map( ( entry ) => ( {
				kind: entry.kind,
				slug: entry.slug,
				to: choices[ driftKey( entry ) ],
			} ) ),
			{ onSuccess: onDone }
		);

	const choice = ( entry: DesignDrift, to: Direction ) => {
		const value = to === 'design' ? entry.theme : entry.design;
		return (
			<label className={ styles.reviewChoice }>
				<input
					type="radio"
					name={ driftKey( entry ) }
					checked={ choices[ driftKey( entry ) ] === to }
					disabled={ value === undefined || fixDrift.isPending }
					onChange={ () => choose( entry, to ) }
					aria-label={ sprintf(
						/* translators: 1: where the value comes from, "Site" or "DESIGN.md", 2: the value */
						__( '%1$s: %2$s' ),
						to === 'design' ? __( 'Site' ) : __( 'DESIGN.md' ),
						value ?? __( 'Not set' )
					) }
				/>
				<DriftValue kind={ entry.kind } value={ value } />
			</label>
		);
	};

	return (
		<>
			<DialogHeader>
				<DialogTitle>
					{ sprintf(
						/* translators: %d: number of differences */
						_n( 'Settle %d difference', 'Settle %d differences', drift.length ),
						drift.length
					) }
				</DialogTitle>
				<DialogDescription>
					{ __(
						'Choose which value to keep for each style. Values saved in the Site Editor take priority over theme.json.'
					) }
				</DialogDescription>
			</DialogHeader>
			<div className={ styles.review }>
				<div className={ styles.reviewRow }>
					<span />
					<span className={ styles.reviewColumn }>
						{ __( 'Site' ) }
						<Button
							type="button"
							variant="inline-accent"
							size="inline"
							aria-label={ __( 'Choose all site values' ) }
							onClick={ () => chooseAll( 'design' ) }
						>
							{ __( 'Choose all' ) }
						</Button>
					</span>
					<span className={ styles.reviewColumn }>
						{ __( 'DESIGN.md' ) }
						<Button
							type="button"
							variant="inline-accent"
							size="inline"
							aria-label={ __( 'Choose all DESIGN.md values' ) }
							onClick={ () => chooseAll( 'theme' ) }
						>
							{ __( 'Choose all' ) }
						</Button>
					</span>
				</div>
				{ groups( drift ).map( ( group ) => (
					<section key={ group.title } className={ styles.reviewGroup }>
						<h3 className={ styles.reviewGroupTitle }>{ group.title }</h3>
						{ group.entries.map( ( entry ) => (
							<div
								key={ driftKey( entry ) }
								role="radiogroup"
								aria-label={ driftLabel( entry ) }
								className={ styles.reviewRow }
							>
								<span className={ styles.reviewName }>
									{ driftLabel( entry ) }
									{ entry.siteEditor ? <Badge size="xs">{ __( 'Site Editor' ) }</Badge> : null }
								</span>
								{ choice( entry, 'design' ) }
								{ choice( entry, 'theme' ) }
							</div>
						) ) }
					</section>
				) ) }
			</div>
			{ fixDrift.error ? (
				<p className={ styles.driftError } role="alert">
					{ __( 'Couldn’t update the styles' ) }
				</p>
			) : null }
			<DialogFooter>
				<span className={ styles.reviewOutcome }>
					{ fixDrift.isPending ? <Spinner aria-label={ __( 'Updating the styles' ) } /> : null }
					{ outcome( Object.values( choices ) ) }
				</span>
				<DialogClose render={ <Button type="button" /> }>{ __( 'Cancel' ) }</DialogClose>
				<Button type="button" variant="accent" disabled={ fixDrift.isPending } onClick={ apply }>
					{ __( 'Apply' ) }
				</Button>
			</DialogFooter>
		</>
	);
}

export function DriftReviewDialog( {
	siteId,
	drift,
	open,
	onOpenChange,
}: {
	siteId: string;
	drift: DesignDrift[];
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
} ) {
	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent layout="compact" className={ styles.reviewDialog }>
				<DriftReview siteId={ siteId } drift={ drift } onDone={ () => onOpenChange( false ) } />
			</DialogContent>
		</Dialog>
	);
}
