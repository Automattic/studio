import { z } from 'zod';

// A credential in a provider's config, which Studio keeps in the system's keychain rather than
// in its config file. `writeOnly` marks it, as it marks a secret in a form.
export const secret = () => z.string().min( 1 ).meta( { writeOnly: true } );

function isSecret( field: z.ZodType ): boolean {
	return (
		field.meta()?.writeOnly === true ||
		( field instanceof z.ZodOptional && isSecret( field.unwrap() as z.ZodType ) )
	);
}

// The fields of a config schema made with `secret()`, in any of its variants.
export function getSecretFields( schema: z.ZodType ): string[] {
	const variants = schema instanceof z.ZodDiscriminatedUnion ? schema.options : [ schema ];
	const fields = variants.flatMap( ( variant ) =>
		variant instanceof z.ZodObject
			? Object.entries( variant.shape as Record< string, z.ZodType > )
					.filter( ( [ , field ] ) => isSecret( field ) )
					.map( ( [ name ] ) => name )
			: []
	);
	return [ ...new Set( fields ) ];
}
