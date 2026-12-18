#!/usr/bin/env node
// Stands in for the `studio` CLI: appends its arguments and the env that
// picks its sites to FAKE_STUDIO_LOG, one JSON line per call.
import { appendFileSync } from 'node:fs';

appendFileSync(
	process.env.FAKE_STUDIO_LOG,
	`${ JSON.stringify( {
		args: process.argv.slice( 2 ),
		DEV_CONFIG_DIR: process.env.DEV_CONFIG_DIR ?? null,
		STUDIO_PROCESS_MANAGER_HOME: process.env.STUDIO_PROCESS_MANAGER_HOME ?? null,
	} ) }\n`
);
