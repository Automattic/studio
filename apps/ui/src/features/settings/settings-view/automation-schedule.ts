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
	one_time: () => __( 'Once' ),
	webhook: () => __( 'When another service calls it' ),
};

const isNumber = ( field: string ) => /^\d+$/.test( field );

// Day 4 of 1970 was a Sunday, as day 0 and 7 are in cron.
export const weekdayName = ( day: string, locale?: string ) =>
	new Intl.DateTimeFormat( locale, { weekday: 'long', timeZone: 'UTC' } ).format(
		Date.UTC( 1970, 0, 4 + ( Number( day ) % 7 ) )
	);

function describeWeekdays( field: string, locale?: string ) {
	if ( field === '1-5' ) return __( 'Every weekday' );
	if ( ! /^[0-7](,[0-7])*$/.test( field ) ) return undefined;
	const names = field.split( ',' ).map( ( day ) => weekdayName( day, locale ) );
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

export interface SimpleSchedule {
	repeat: 'hour' | 'day' | 'weekday' | 'week';
	// Like "09:00". An hourly one only uses its minutes.
	time: string;
	// Day of the week in cron, where 0 is Sunday. Only a weekly one uses it.
	day: string;
}

/** The parts of a schedule the form can show, or nothing for any other. */
export function parseSchedule( schedule: string ): SimpleSchedule | undefined {
	const [ , minute, hour, days ] =
		schedule.trim().match( /^([0-5]?\d) (\*|[01]?\d|2[0-3]) \* \* (\*|1-5|[0-7])$/ ) ?? [];
	if ( ! minute || ( hour === '*' && days !== '*' ) ) return undefined;
	const time = `${ hour === '*' ? '09' : hour.padStart( 2, '0' ) }:${ minute.padStart( 2, '0' ) }`;
	const daily = { time, day: '1' };
	if ( hour === '*' ) return { ...daily, repeat: 'hour' };
	if ( days === '*' ) return { ...daily, repeat: 'day' };
	if ( days === '1-5' ) return { ...daily, repeat: 'weekday' };
	return { time, repeat: 'week', day: String( Number( days ) % 7 ) };
}

export function toCron( { repeat, time, day }: SimpleSchedule ): string {
	const [ hour, minute ] = time.split( ':' ).map( Number );
	if ( repeat === 'hour' ) return `${ minute } * * * *`;
	return `${ minute } ${ hour } * * ${ { day: '*', weekday: '1-5', week: day }[ repeat ] }`;
}
