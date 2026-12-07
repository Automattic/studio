import { compareProviders } from '@/features/model-presentation';
import { getProvider, type ProviderId } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { SettingsGroup } from './rows';
import type { ReactNode } from 'react';

export function ProviderGroups< Id extends ProviderId >( {
	providers,
	firstConnected,
	availableTitle = __( 'Available' ),
	availableDescription,
	children,
}: {
	providers: Id[];
	firstConnected?: Id | null;
	availableTitle?: string;
	availableDescription: ReactNode;
	children: ( id: Id ) => ReactNode;
} ) {
	const { data: user } = useAuthUser();
	const { data: settings } = useAiSettings();
	const connected: Id[] = [];
	const available: Id[] = [];
	for ( const id of providers
		.slice()
		.sort( ( a, b ) => compareProviders( a, b, firstConnected ) ) ) {
		const hasAccount =
			id === 'wpcom'
				? !! user
				: !! getProvider( id ).account && !! settings?.accounts[ id ]?.connected;
		( hasAccount ? connected : available ).push( id );
	}
	return (
		<>
			{ connected.length > 0 && (
				<SettingsGroup title={ __( 'Connected' ) }>{ connected.map( children ) }</SettingsGroup>
			) }
			{ available.length > 0 && (
				<SettingsGroup title={ availableTitle } description={ availableDescription }>
					{ available.map( children ) }
				</SettingsGroup>
			) }
		</>
	);
}
