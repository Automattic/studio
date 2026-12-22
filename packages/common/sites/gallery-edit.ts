import { z } from 'zod';
import { runCliCommand, type ExecuteCliCommand } from '@studio/common/lib/cli-process';

export async function undoSessionImage(
	execute: ExecuteCliCommand,
	sessionId: string,
	id: string
) {
	const { restored } = await runCliCommand(
		execute,
		[
			'code',
			'sessions',
			'_undo-image',
			z
				.string()
				.regex( /^\w[\w-]*$/ )
				.parse( sessionId ),
			z.uuid().parse( id ),
		],
		z.object( { restored: z.boolean() } )
	);
	return restored;
}
