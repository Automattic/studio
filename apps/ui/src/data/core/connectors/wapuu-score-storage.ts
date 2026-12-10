import { createStoredMap } from '@/lib/stored-map';

// The Wapuu World high score for the browser connector, which has no user-settings store. Keeps
// only the highest score, like the desktop's saveWapuuScore.
const scores = createStoredMap< number >();

export function readWapuuScore( key: string ): number | undefined {
	const score = scores.get( key );
	return typeof score === 'number' && Number.isFinite( score ) ? score : undefined;
}

export function writeWapuuScore( key: string, score: number ): void {
	if ( score > ( readWapuuScore( key ) ?? 0 ) ) scores.set( key, score );
}
