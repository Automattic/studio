import { useFocusEffect, useTheme } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Button, FlatList, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Routes } from '../../App';
import type { Site } from '../lib/agent-card';
import { loadSites } from '../lib/storage';
import { AgentIcon, host, Issue, Label, styles } from '../ui';

export function SitesScreen( { navigation }: NativeStackScreenProps< Routes, 'Sites' > ) {
	const { colors } = useTheme();
	const [ sites, setSites ] = useState< Site[] >();
	const [ error, setError ] = useState( false );
	useFocusEffect(
		useCallback( () => {
			let active = true;
			setError( false );
			loadSites().then(
				( value ) => {
					if ( active ) setSites( value );
				},
				() => {
					if ( active ) setError( true );
				}
			);
			return () => {
				active = false;
			};
		}, [] )
	);

	return (
		<SafeAreaView edges={ [ 'bottom', 'left', 'right' ] } style={ styles.page }>
			<View style={ styles.padded }>
				<Button title="Add site" onPress={ () => navigation.navigate( 'AddSite' ) } />
			</View>
			{ error ? (
				<View style={ styles.padded }>
					<Issue text="Could not load your sites." />
				</View>
			) : ! sites ? (
				<ActivityIndicator />
			) : (
				<FlatList
					data={ sites }
					keyExtractor={ ( site ) => site.origin }
					ListEmptyComponent={
						<View style={ styles.padded }>
							<Label>Connect a WordPress site to chat with its agent.</Label>
						</View>
					}
					renderItem={ ( { item } ) => (
						<Pressable
							accessibilityRole="button"
							onPress={ () => navigation.navigate( 'Site', { site: item } ) }
							style={ ( { pressed } ) => [
								styles.row,
								{ borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
							] }
						>
							<AgentIcon name={ item.name } uri={ item.iconUrl } />
							<View style={ styles.grow }>
								<Label style={ styles.title }>{ item.name }</Label>
								<Label>{ host( item.origin ) }</Label>
							</View>
						</Pressable>
					) }
				/>
			) }
		</SafeAreaView>
	);
}
