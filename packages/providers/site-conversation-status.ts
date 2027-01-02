import { z } from 'zod';

const id = z.string().min( 1 );
const optionalRows = < T >( schema: z.ZodType< T > ) =>
	z
		.array( z.unknown() )
		.transform( ( rows ) =>
			rows.flatMap( ( row ) => {
				const parsed = schema.safeParse( row );
				return parsed.success ? [ parsed.data ] : [];
			} )
		)
		.optional()
		.catch( undefined );

export const agentIds = optionalRows( id );
export const waitingAgents = optionalRows(
	z.object( {
		agent: id,
		wait_id: id,
		wake_at: z.iso.datetime( { offset: true } ),
		reason: z.string().nullish().catch( undefined ),
	} )
);
export const agentActivity = optionalRows( z.object( { agent: id, run_id: id, label: id } ) );
