import {
	Alert,
	AlertActions,
	AlertDescription,
	AlertTitle,
	Button,
	Spinner,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { GitCompareArrows } from 'lucide-react';
import { useState } from 'react';
import { useFixSiteDesignDrift } from '@/data/queries/use-site-design';
import { joinWithAnd } from '../blueprint-description';
import { type DriftGroup, DriftReviewDialog, driftGroup, driftLabel } from './drift-review';
import styles from './style.module.css';
import type { DesignDrift, DesignFix } from '@studio/design-md';

function summary( drift: DesignDrift[] ): string {
	if ( drift.length <= 2 ) {
		return joinWithAnd( drift.map( driftLabel ) );
	}
	const groups: Record< DriftGroup, string > = {
		colors: __( 'colors' ),
		typography: __( 'typography' ),
		spacing: __( 'spacing' ),
	};
	return sprintf(
		/* translators: 1: number of differences, 2: list of kinds, e.g. "colors and typography" */
		_n( '%1$d difference in %2$s', '%1$d differences in %2$s', drift.length ),
		drift.length,
		joinWithAnd( [ ...new Set( drift.map( ( entry ) => groups[ driftGroup( entry ) ] ) ) ] )
	);
}

function source( drift: DesignDrift[] ): string {
	const saved = drift.filter( ( entry ) => entry.siteEditor ).length;
	if ( saved === drift.length ) {
		return __( 'Saved in the Site Editor.' );
	}
	return saved ? __( 'Saved in the Site Editor and theme.json.' ) : __( 'Set in theme.json.' );
}

export function DriftBanner( { siteId, drift }: { siteId: string; drift: DesignDrift[] } ) {
	const [ reviewing, setReviewing ] = useState( false );
	const fixDrift = useFixSiteDesignDrift( siteId );
	const fix = ( entries: DesignDrift[], to: DesignFix[ 'to' ] ) =>
		fixDrift.mutate( entries.map( ( { kind, slug } ) => ( { kind, slug, to } ) ) );
	const kept = drift.filter( ( entry ) => entry.theme !== undefined );
	const action = ( label: string, hint: string, disabled: boolean, onClick: () => void ) => (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button type="button" disabled={ fixDrift.isPending || disabled } onClick={ onClick } />
				}
			>
				{ label }
			</TooltipTrigger>
			<TooltipContent>{ hint }</TooltipContent>
		</Tooltip>
	);

	return (
		<Alert
			variant="info"
			role="status"
			className={ styles.driftBanner }
			aria-busy={ fixDrift.isPending }
		>
			<GitCompareArrows size={ 16 } aria-hidden />
			<AlertTitle>{ __( 'The site’s styles differ from DESIGN.md' ) }</AlertTitle>
			<AlertDescription>
				{ sprintf(
					/* translators: 1: what differs, 2: where the site's values come from */
					__( '%1$s. %2$s' ),
					summary( drift ),
					source( drift )
				) }{ ' ' }
				<Button
					type="button"
					variant="inline-accent"
					size="inline"
					disabled={ fixDrift.isPending }
					onClick={ () => setReviewing( true ) }
				>
					{ __( 'Review differences' ) }
				</Button>
			</AlertDescription>
			<AlertActions className={ styles.driftActions }>
				{ action(
					__( 'Keep site styles' ),
					__( 'Write what the site shows into DESIGN.md' ),
					! kept.length,
					() => fix( kept, 'design' )
				) }
				{ action(
					__( 'Use DESIGN.md styles' ),
					__( 'Bring the site back to DESIGN.md, replacing what the Site Editor saved' ),
					false,
					() => fix( drift, 'theme' )
				) }
				{ fixDrift.isPending ? <Spinner aria-label={ __( 'Updating the styles' ) } /> : null }
			</AlertActions>
			{ fixDrift.error ? (
				<p className={ styles.driftError } role="alert">
					{ __( 'Couldn’t update the styles' ) }
				</p>
			) : null }
			<DriftReviewDialog
				siteId={ siteId }
				drift={ drift }
				open={ reviewing }
				onOpenChange={ setReviewing }
			/>
		</Alert>
	);
}
