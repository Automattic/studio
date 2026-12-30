import { expect, it } from 'vitest';
import { describeSchedule, parseSchedule, toCron } from './automation-schedule';

it.each( [
	[ 'every_3_days', 'Every 3 days' ],
	[ '@daily', 'Every day' ],
	[ 'webhook', 'When another service calls it' ],
	[ '*/15 * * * *', 'Every 15 minutes' ],
	[ '5 * * * *', 'Every hour' ],
	[ '0 */6 * * *', 'Every 6 hours' ],
	[ '30 9 * * *', 'Every day' ],
	[ '0 9 * * 1-5', 'Every weekday' ],
	[ '0 9 * * 7', 'Every Sunday' ],
	[ '0 9 * * 1,3,5', 'Every Monday, Wednesday, and Friday' ],
	[ '0 9 1 * *', 'Every month' ],
	[ '0 9,17 * * *', 'On a schedule' ],
	[ '0 9 1 1 *', 'On a schedule' ],
	[ 'my_own_interval', 'On a schedule' ],
] )( 'says how often %s runs', ( schedule, words ) => {
	expect( describeSchedule( schedule, 'en' ) ).toBe( words );
} );

it( 'edits a simple schedule without changing it, and leaves others alone', () => {
	for ( const cron of [ '5 * * * *', '30 14 * * *', '0 9 * * 1-5', '0 10 * * 3' ] ) {
		expect( toCron( parseSchedule( cron )! ) ).toBe( cron );
	}
	for ( const other of [ '0 9 * * 1,5', '0 9 1 * *', '5 * * * 1', '*/5 * * * *', 'daily' ] ) {
		expect( parseSchedule( other ) ).toBeUndefined();
	}
} );
