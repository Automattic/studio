import { __, _n, sprintf } from '@wordpress/i18n';

const minutes = ( count: number ) =>
	/* translators: %d: a number of minutes. */
	sprintf( _n( 'Every minute', 'Every %d minutes', count ), count );

const hours = ( count: number ) =>
	/* translators: %d: a number of hours. */
	sprintf( _n( 'Every hour', 'Every %d hours', count ), count );

const days = ( count: number ) =>
	/* translators: %d: a number of days. */
	sprintf( _n( 'Every day', 'Every %d days', count ), count );

// The schedules Data Machine and cron have names for.
const NAMED: Record< string, () => string > = {
	every_5_minutes: () => minutes( 5 ),
	every_15_minutes: () => minutes( 15 ),
	hourly: () => hours( 1 ),
	every_2_hours: () => hours( 2 ),
	every_4_hours: () => hours( 4 ),
	qtrdaily: () => hours( 6 ),
	twicedaily: () => hours( 12 ),
	daily: () => days( 1 ),
	every_3_days: () => days( 3 ),
	weekly: () => __( 'Every week' ),
	monthly: () => __( 'Every month' ),
	one_time: () => __( 'Once' ),
	manual: () => __( 'When someone starts it' ),
	webhook: () => __( 'When another service calls it' ),
};

const isNumber = ( field: string ) => /^\d+$/.test( field );

function describeWeekdays( field: string, locale?: string ) {
	if ( field === '1-5' ) return __( 'Every weekday' );
	if ( ! /^[0-7](,[0-7])*$/.test( field ) ) return undefined;
	// Day 4 of 1970 was a Sunday, as day 0 and 7 are in cron.
	const names = field
		.split( ',' )
		.map( ( day ) =>
			new Intl.DateTimeFormat( locale, { weekday: 'long', timeZone: 'UTC' } ).format(
				Date.UTC( 1970, 0, 4 + ( Number( day ) % 7 ) )
			)
		);
	return sprintf(
		/* translators: %s: one or more days of the week, like "Monday and Friday". */
		__( 'Every %s' ),
		new Intl.ListFormat( locale ).format( names )
	);
}

/** How often a site's automation runs, in words. Its clock is the site's, so the time isn't said. */
export function describeSchedule( schedule: string, locale?: string ): string {
	const named = NAMED[ schedule.replace( /^@/, '' ) ];
	if ( named ) return named();
	const [ minute, hour, day, month, weekday, more ] = schedule.trim().split( /\s+/ );
	const other = __( 'On a schedule' );
	if ( ! weekday || more || month !== '*' ) return other;
	const step = ( field: string ) => Number( field.match( /^\*\/([1-9]\d*)$/ )?.[ 1 ] );
	if ( day === '*' && weekday === '*' ) {
		if ( hour === '*' ) {
			if ( minute === '*' ) return minutes( 1 );
			if ( isNumber( minute ) ) return hours( 1 );
			return step( minute ) ? minutes( step( minute ) ) : other;
		}
		if ( ! isNumber( minute ) ) return other;
		if ( isNumber( hour ) ) return days( 1 );
		return step( hour ) ? hours( step( hour ) ) : other;
	}
	if ( ! isNumber( minute ) || ! isNumber( hour ) ) return other;
	if ( day === '*' ) return describeWeekdays( weekday, locale ) ?? other;
	return weekday === '*' && isNumber( day ) ? NAMED.monthly() : other;
}
