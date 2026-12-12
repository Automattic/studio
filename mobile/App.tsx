import 'react-native-url-polyfill/auto';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Site } from './src/lib/chat-index';
import type { Session } from './src/lib/conversations';
import { SitesScreen } from './src/screens/SitesScreen';
import { AddSiteScreen } from './src/screens/AddSiteScreen';
import { SiteScreen } from './src/screens/SiteScreen';
import { ThreadScreen } from './src/screens/ThreadScreen';
import { studioTheme } from './src/theme';

export type Routes = {
	Sites: { reauth?: boolean } | undefined;
	AddSite: undefined;
	Site: { site: Site };
	Thread: {
		site: Site;
		session?: Session;
		contextId?: string;
		title: string;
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
						name="Thread"
						component={ ThreadScreen }
						options={ ( { route } ) => ( { title: route.params.title } ) }
					/>
				</Stack.Navigator>
			</NavigationContainer>
		</SafeAreaProvider>
	);
}
