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
	availableSettingId,
	availableDescription,
	connectedDescription,
	children,
	optionsFor,
}: {
	providers: Id[];
	firstConnected?: Id | null;
	availableTitle?: string;
	availableSettingId?: string;
	availableDescription: ReactNode;
	connectedDescription?: ReactNode;
	children: ( id: Id, method?: string ) => ReactNode;
	optionsFor?: ( id: Id ) => { method?: string; label: string }[];
} ) {
	const { data: user } = useAuthUser();
	const { data: settings } = useAiSettings();
	const rows = providers.flatMap< { id: Id; method?: string; label: string; connected: boolean } >(
		( id ) => {
			const hasAccount =
				id === 'wpcom'
					? !! user
					: !! getProvider( id ).account && !! settings?.accounts[ id ]?.connected;
			const account = settings?.accounts[ id ];
			return ( optionsFor?.( id ) ?? [ { label: getProvider( id ).label } ] ).map( ( option ) => ( {
				...option,
				id,
				connected:
					hasAccount &&
					( ! option.method ||
						( account?.connected === true && account.method === option.method ) ),
			} ) );
		}
	);
	rows.sort( ( a, b ) =>
		a.id === 'local-llm' ||
		b.id === 'local-llm' ||
		a.id === firstConnected ||
		b.id === firstConnected
			? compareProviders( a.id, b.id, firstConnected )
			: a.label.localeCompare( b.label )
	);
	const connected = rows.filter( ( row ) => row.connected );
	const available = rows.filter( ( row ) => ! row.connected );
	return (
		<>
			{ connected.length > 0 && (
				<SettingsGroup title={ __( 'Connected' ) } description={ connectedDescription }>
					{ connected.map( ( { id, method } ) => children( id, method ) ) }
				</SettingsGroup>
			) }
			{ ( available.length > 0 || availableSettingId ) && (
				<SettingsGroup
					title={ availableTitle }
					settingId={ availableSettingId }
					showCopyLink={ !! availableSettingId }
					description={
						available.length > 0
							? availableDescription
							: __( 'All available model providers are connected.' )
					}
				>
					{ available.map( ( { id, method } ) => children( id, method ) ) }
				</SettingsGroup>
			) }
		</>
	);
}
