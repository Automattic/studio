/**
 * A page of a site as its server renders it for a visitor.
 */

export async function render( url: string ): Promise< string | undefined > {
	const response = await fetch( url, { signal: AbortSignal.timeout( 10_000 ) } ).catch(
		() => undefined
	);
	return response?.text().catch( () => undefined );
}
