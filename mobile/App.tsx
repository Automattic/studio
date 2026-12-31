import './src/lib/polyfills';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Place, Site } from './src/lib/site';
import { SitesScreen } from './src/screens/SitesScreen';
import { AddSiteScreen } from './src/screens/AddSiteScreen';
import { SiteScreen } from './src/screens/SiteScreen';
import { ConversationScreen } from './src/screens/ConversationScreen';
import { studioTheme } from './src/theme';

export type Routes = {
	Sites: { reauth?: boolean } | undefined;
	AddSite: undefined;
	Site: { site: Site };
	Conversation: {
		site: Site;
		kind: Place[ 'kind' ];
		// None yet for a new chat.
		id?: string;
		title: string;
		isThread?: boolean;
		firstPrompt?: string;
	};
};

const Stack = createNativeStackNavigator< Routes >();

export default function App() {
	const dark = useColorScheme() === 'dark';
	return (
		<SafeAreaProvider>
			<NavigationContainer theme={ studioTheme( dark ) }>
				<StatusBar style={ dark ? 'light' : 'dark' } />
				<Stack.Navigator>
					<Stack.Screen
						name="Sites"
						component={ SitesScreen }
						options={ { title: 'WordPress Studio' } }
					/>
					<Stack.Screen
						name="AddSite"
						component={ AddSiteScreen }
						options={ { title: 'Add a self-hosted site' } }
					/>
					<Stack.Screen
						name="Site"
						component={ SiteScreen }
						options={ ( { route } ) => ( { title: route.params.site.name } ) }
					/>
					<Stack.Screen
						name="Conversation"
						component={ ConversationScreen }
						options={ ( { route } ) => ( { title: route.params.title } ) }
					/>
				</Stack.Navigator>
			</NavigationContainer>
		</SafeAreaProvider>
	);
}
