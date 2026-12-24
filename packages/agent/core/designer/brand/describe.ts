import { designGrid, type BrandTokens } from '../tokens';
import { coloursByJob } from './palette';
import { casing, typefaces } from './type';

/** The tokens as the painter of an opening reads them. */
export function describeTokens( tokens: BrandTokens ): string {
	const { color, typography, spacing, shape, chrome } = tokens;
	const { fontSizes: sizes, lineHeight, letterSpacing } = typography;
	const { grounds, marks } = coloursByJob( tokens );
	const grid = designGrid( tokens );
	const step = Math.round( grid.columnWidth + grid.gap );
	const opacity = chrome.spec?.rule.opacity;
	return [
		`Canvas width ${ spacing.canvasWidth } px; all sizes are canvas pixels.`,
		`Palette (only these colours): ${ [
			...grounds.map(
				( { hex, name, role, ink } ) =>
					`${ hex } ${ name } (${ role }, a ground, ink on it ${ ink })`
			),
			...marks.map( ( { hex, name, role } ) => `${ hex } ${ name } (${ role }, never a ground)` ),
		].join( '; ' ) }. Page background ${ color.background } with ${
			color.foreground
		} on it, primary ${ color.primary } with ${
			color.primaryForeground
		} on it. Ink follows the ground behind it, not the page: a block takes the ink of whatever it sits on, or a muted or accent entry chosen to read against that same ground.`,
		`Typefaces (only these): ${ typefaces( typography ) }.`,
		`Type scale: ${ Object.entries( sizes )
			.map( ( [ role, size ] ) => `${ role } ${ size }` )
			.join( ', ' ) }. Line heights: display ${ lineHeight.display }, headings ${
			lineHeight.heading
		}, body ${ lineHeight.body }. Letter spacing (em): display ${
			letterSpacing.display
		}, headings ${ letterSpacing.heading }, body ${ letterSpacing.body }.`,
		`Casing: display headline ${ casing( typography.casing.display ) }; section headings ${ casing(
			typography.casing.headings
		) }; nav ${ casing( typography.casing.nav ) }; buttons ${ casing(
			typography.casing.button
		) }.`,
		`Spacing: base unit ${ spacing.unit }, scale ${ spacing.scale.join( '/' ) }, outer gutter ${
			spacing.gutter
		}, section padding ${ spacing.sectionPadding }, component gap ${ spacing.componentGap }${
			spacing.foldOffset === undefined ? '' : `, fold offset ${ spacing.foldOffset }`
		}.`,
		`Grid (strict): content width ${ grid.contentWidth } px starting at x ${ grid.left }, ${
			grid.columns
		} columns of ${ Math.round( grid.columnWidth ) } px with ${
			grid.gap
		} px gaps; column n starts at x ${
			grid.left
		} + (n - 1) x ${ step }. Use the grid for meaningful alignment and grouping. Track spans do not require every visible element to fill a rectangular container; text may keep an intrinsic reading measure and artwork its natural silhouette. Preserve the direction's spatial relationships, including deliberate overlaps and full-bleed grounds.`,
		`Shape: button radius ${ shape.buttonRadius }, card radius ${ shape.cardRadius }, border width ${ shape.borderWidth }.`,
		`Chrome: buttons ${ chrome.button }; links ${ chrome.link }; rules ${ chrome.rule }${
			opacity === undefined
				? ''
				: ` (every rule and border is the ink of the ground it sits on at ${ Math.round(
						opacity * 100
				  ) }% opacity, never a full-strength line)`
		}; navigation ${ chrome.navigation }.`,
		`Imagery: ${ tokens.imagery }`,
		`Motifs: ${ tokens.motifs }`,
	].join( '\n' );
}
