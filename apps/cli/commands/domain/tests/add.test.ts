import { runCommand } from 'cli/commands/domain/add';
import { wpcomDomains } from 'cli/lib/domains';
import { requireAuthToken } from 'cli/lib/wpcom-auth';

vi.mock( 'cli/lib/wpcom-auth', () => ( { requireAuthToken: vi.fn() } ) );
vi.mock( '@studio/providers/services', () => {
	const domains = { find: vi.fn(), check: vi.fn(), addToCart: vi.fn() };
	return { getProviderServices: () => ( { sites: { domains } } ) };
} );

const site = { id: 42, name: 'Farm', url: 'https://farm.example.com', hostedElsewhere: false };
const checkoutUrl = 'https://wordpress.com/checkout/farm.example.com';
const options = { remoteSite: 'farm.example.com', sitePath: '/nowhere' };

beforeEach( () => {
	vi.resetAllMocks();
	vi.mocked( requireAuthToken ).mockResolvedValue( { id: 1, accessToken: 'token' } as never );
	vi.mocked( wpcomDomains.find ).mockResolvedValue( site );
	vi.mocked( wpcomDomains.addToCart ).mockResolvedValue( { checkoutUrl } );
} );

it( 'registers an available domain and returns the checkout', async () => {
	vi.mocked( wpcomDomains.check ).mockResolvedValue( {
		domain: 'farm.com',
		kinds: [ 'register' ],
		price: '€13',
		free: true,
	} );

	await expect( runCommand( { ...options, domain: 'farm.com' } ) ).resolves.toEqual( {
		domain: 'farm.com',
		kind: 'register',
		site,
		onItsOwn: false,
		price: '€13',
		free: true,
		checkoutUrl,
	} );
	expect( wpcomDomains.addToCart ).toHaveBeenCalledWith( { token: 'token' }, site, {
		domain: 'farm.com',
		kind: 'register',
		authCode: undefined,
		source: 'studio-cli',
	} );
} );

it( 'asks how to add a registered domain, and fails when no one can answer', async () => {
	vi.mocked( wpcomDomains.check ).mockResolvedValue( {
		domain: 'taken.com',
		kinds: [ 'transfer', 'connect' ],
	} );

	await expect( runCommand( { ...options, domain: 'taken.com' } ) ).rejects.toThrow( '--transfer' );
	expect( wpcomDomains.addToCart ).not.toHaveBeenCalled();

	await runCommand( {
		...options,
		domain: 'taken.com',
		chooseKind: async () => 'connect',
		attribution: { source: 'studio-mcp', aiSessionId: 'session-1' },
	} );
	expect( wpcomDomains.addToCart ).toHaveBeenCalledWith( { token: 'token' }, site, {
		domain: 'taken.com',
		kind: 'connect',
		authCode: undefined,
		source: 'studio-mcp',
		aiSessionId: 'session-1',
	} );
} );

it( 'buys the domain on its own for a site WordPress.com doesn’t host', async () => {
	vi.mocked( wpcomDomains.find ).mockResolvedValue( { ...site, hostedElsewhere: true } );
	vi.mocked( wpcomDomains.check ).mockResolvedValue( {
		domain: 'taken.com',
		kinds: [ 'transfer', 'connect' ],
	} );

	await expect(
		runCommand( { ...options, domain: 'taken.com', authCode: 'code' } )
	).resolves.toMatchObject( { kind: 'transfer', onItsOwn: true } );
	expect( wpcomDomains.check ).toHaveBeenCalledWith( { token: 'token' }, 'taken.com', undefined );
	expect( wpcomDomains.addToCart ).toHaveBeenCalledWith( { token: 'token' }, undefined, {
		domain: 'taken.com',
		kind: 'transfer',
		authCode: 'code',
		source: 'studio-cli',
	} );
} );
