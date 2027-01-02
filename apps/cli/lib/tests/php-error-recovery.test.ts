import { describe, expect, it } from 'vitest';
import { getRecoveryErrorMessage, isRecoverableStartError } from 'cli/lib/php-error-recovery';

describe( 'isRecoverableStartError', () => {
	it( 'treats WordPress bootstrap failures as recoverable', () => {
		expect(
			isRecoverableStartError(
				new Error(
					'Failed to set admin credentials: SQLite database connection failed: file is not a database'
				)
			)
		).toBe( true );
	} );

	it( 'does not recover from port conflicts or aborted starts', () => {
		expect(
			isRecoverableStartError( new Error( 'listen EADDRINUSE: address already in use' ) )
		).toBe( false );
		expect( isRecoverableStartError( new Error( 'Operation aborted' ) ) ).toBe( false );
	} );
} );

describe( 'getRecoveryErrorMessage', () => {
	it( 'extracts a SQLite bootstrap failure from a WordPress error page', () => {
		const error = new Error(
			'Failed to set admin credentials: <div class="wp-die-message">SQLite database connection failed: SQLSTATE[HY000]: General error: 26 file is not a database</div>'
		);
		expect( getRecoveryErrorMessage( error ) ).toBe(
			'SQLite database connection failed: SQLSTATE[HY000]: General error: 26 file is not a database'
		);
	} );

	it( 'extracts a MySQL connection failure', () => {
		expect(
			getRecoveryErrorMessage( new Error( 'Error establishing a database connection' ) )
		).toBe( 'Error establishing a database connection' );
	} );
} );
