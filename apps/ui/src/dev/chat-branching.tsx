import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import { App } from '@/app';
import { createInMemoryConnector, makeSession, makeSite } from '@/test/in-memory-connector';
import { promptEntry, assistantTextEntry, turnClosedEntry } from '@/test/session-entries';
const params = new URLSearchParams( location.search );
const site = makeSite( { id: 'bistro', name: 'Neighborhood bistro', running: false } );
const summary = makeSession( {
	id: 'branch-source',
	title: 'A warmer welcome',
	ownerSiteId: site.id,
	ownerSitePath: site.path,
} );
const entries = [
	promptEntry( 'Keep the language casual.' ),
	assistantTextEntry(
		'Try **Good food. Familiar faces.** for the headline.\n\nSeasonal cooking, a table by the window, and a reason to stay a little longer.'
	),
	turnClosedEntry( 'success' ),
	promptEntry( 'Could we make it shorter?' ),
	assistantTextEntry( 'Try **Your neighborhood table.**' ),
	{ ...turnClosedEntry( 'success' ), id: 'shorter-closed' },
];
const connector = createInMemoryConnector(
	{
		sites: [ site ],
		sessions: [ { summary, entries } ],
		preferences: { colorScheme: params.get( 'scheme' ) === 'dark' ? 'dark' : 'light' },
	},
	{
		getOnboardingCompleted: async () => true,
		...( params.has( 'legacy' ) ? { branchSession: undefined } : {} ),
	}
);
createRoot( document.getElementById( 'root' )! ).render(
	<App
		connector={ connector }
		queryClient={ new QueryClient() }
		history={ createMemoryHistory( { initialEntries: [ `/sessions/${ summary.id }` ] } ) }
	/>
);
