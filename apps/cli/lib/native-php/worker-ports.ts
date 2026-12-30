import net from 'node:net';

// Returns `count` distinct free ports for the PHP workers. Every probe stays bound until all the
// ports are chosen, so the OS can't hand a port that was just released to the next probe.
export async function getAvailablePorts(
	count: number,
	reserved?: Set< number >
): Promise< number[] > {
	const servers: net.Server[] = [];
	const ports: number[] = [];
	try {
		while ( ports.length < count ) {
			const server = net.createServer().unref();
			servers.push( server );
			await new Promise< void >( ( resolve, reject ) => {
				server.once( 'error', reject );
				server.listen( 0, '127.0.0.1', resolve );
			} );
			const { port } = server.address() as net.AddressInfo;
			if ( ! reserved?.has( port ) ) {
				ports.push( port );
			}
		}
		// Reserve before closing the probes, so concurrent launches cannot reuse a
		// port between the probe closing and PHP binding it.
		ports.forEach( ( port ) => reserved?.add( port ) );
		return ports;
	} finally {
		await Promise.all(
			servers.map( ( server ) => new Promise( ( resolve ) => server.close( resolve ) ) )
		);
	}
}
