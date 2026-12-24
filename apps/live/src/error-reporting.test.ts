import { expect, it } from 'vitest';
import { expectedError, isExpectedError } from './error-reporting';
import { ServiceError } from './service';

it( 'leaves refusals and stopped requests out of the reports, and failures in', () => {
	expect( isExpectedError( new ServiceError( 409, 'Leased' ) ) ).toBe( true );
	expect( isExpectedError( { statusCode: 403, error: 'unauthorized' } ) ).toBe( true );
	expect( isExpectedError( { code: 'rest_cannot_view' } ) ).toBe( true );
	expect( isExpectedError( new DOMException( 'Stopped', 'AbortError' ) ) ).toBe( true );
	expect( expectedError( 'Log in first.' ) ).toMatchObject( { expected: true } );

	expect( isExpectedError( new ServiceError( 502, 'Bad gateway' ) ) ).toBe( false );
	expect( isExpectedError( { statusCode: 500 } ) ).toBe( false );
	expect( isExpectedError( new Error( 'connection: reset' ) ) ).toBe( false );
} );
