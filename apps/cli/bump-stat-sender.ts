import { sendBumpStat } from '@studio/common/lib/bump-stat-request';

for ( const [ group, stat ] of JSON.parse( process.argv[ 2 ] ) as [ string, string ][] ) {
	sendBumpStat( group, stat );
}
