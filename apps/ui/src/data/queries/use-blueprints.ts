import { fetchStudioBlueprints } from '@studio/blueprints';
import { useQuery } from '@tanstack/react-query';
import { useUserLocale } from './use-user-locale';

const BLUEPRINTS_QUERY_KEY = [ 'blueprints' ] as const;

export function useBlueprints( enabled = true ) {
	const locale = useUserLocale();
	return useQuery( {
		queryKey: [ ...BLUEPRINTS_QUERY_KEY, locale ],
		enabled,
		queryFn: () => fetchStudioBlueprints( { locale } ),
		staleTime: 60 * 60 * 1000,
		retry: 1,
	} );
}
