const MAX_SITE_PROMPT_LENGTH = 4_000;

export interface LinkedSiteSetup {
	name?: string;
	prompt?: string;
}

export function parseSiteSetup( params: URLSearchParams ): LinkedSiteSetup | null {
	const names = params.getAll( 'name' );
	const prompts = params.getAll( 'prompt' );
	const name = names[ 0 ]?.trim();
	const prompt = prompts[ 0 ];
	if (
		params.size !== names.length + prompts.length ||
		names.length > 1 ||
		prompts.length > 1 ||
		( names.length === 1 && ( ! name || name.length > 255 || /\p{Cc}/u.test( name ) ) ) ||
		( prompts.length === 1 &&
			( ! prompt.trim() || prompt.length > MAX_SITE_PROMPT_LENGTH || prompt.includes( '\0' ) ) )
	) {
		return null;
	}
	return { ...( name && { name } ), ...( prompt && { prompt } ) };
}
