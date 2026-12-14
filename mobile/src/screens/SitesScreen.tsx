import { useFocusEffect, useTheme } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { useCallback, useRef, useState } from 'react';
import { Pressable, SectionList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Routes } from '../../App';
import type { SelfHostedSite } from '../lib/agent-card';
import type { Site } from '../lib/conversations';
import { loadSites } from '../lib/storage';
import {
	fetchWpcomSites,
	loadWpcomAccount,
	SignInAgainError,
	signInWpcom,
	signOutWpcom,
} from '../lib/wpcom-account';
import type { WpcomSite } from '../lib/wpcom-sites';
import { Action, AgentIcon, errorText, Field, host, Issue, Label, styles } from '../ui';

const siteHost = ( site: Site ) => ( 'provider' in site ? site.host : host( site.origin ) );

export function SitesScreen( { navigation, route }: NativeStackScreenProps< Routes, 'Sites' > ) {
	const { colors } = useTheme();
	const [ selfHosted, setSelfHosted ] = useState< SelfHostedSite[] >( [] );
	const [ wpcom, setWpcom ] = useState< WpcomSite[] >( [] );
	const [ connected, setConnected ] = useState( false );
	const [ expired, setExpired ] = useState( false );
	const [ wpcomError, setWpcomError ] = useState( '' );
	const [ selfHostedError, setSelfHostedError ] = useState( '' );
	const [ actionError, setActionError ] = useState( '' );
	const [ busy, setBusy ] = useState( false );
	const [ loading, setLoading ] = useState( true );
	const [ search, setSearch ] = useState( '' );
	const request = useRef< AbortController | null >( null );

	const refresh = useCallback( async () => {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		const { signal } = controller;
		setLoading( true );
		setWpcomError( '' );
		setSelfHostedError( '' );
		await Promise.all( [
			loadSites().then(
				( sites ) => {
					if ( ! signal.aborted ) setSelfHosted( sites );
				},
				() => {
					if ( ! signal.aborted ) setSelfHostedError( 'Could not load your self-hosted sites.' );
				}
			),
			( async () => {
				try {
					const account = await loadWpcomAccount();
					if ( signal.aborted ) return;
					setConnected( !! account );
					const sites = account ? await fetchWpcomSites( account, signal ) : [];
					if ( signal.aborted ) return;
					setWpcom( sites );
					setExpired( false );
				} catch ( error ) {
					if ( signal.aborted ) return;
					setWpcom( [] );
					setExpired( error instanceof SignInAgainError );
					setWpcomError( errorText( error ) );
				}
			} )(),
		] );
		if ( ! signal.aborted ) setLoading( false );
	}, [] );

	useFocusEffect(
		useCallback( () => {
			void refresh();
			return () => request.current?.abort();
		}, [ refresh ] )
	);

	async function changeAccount( signOut: boolean ) {
		setBusy( true );
		setActionError( '' );
		try {
			if ( signOut ) {
				await signOutWpcom();
			} else {
				if ( Constants.executionEnvironment === ExecutionEnvironment.StoreClient ) {
					throw new Error( 'WordPress.com sign-in needs a development build, not Expo Go.' );
				}
				if ( ! ( await signInWpcom() ) ) return;
			}
			setWpcom( [] );
			navigation.setParams( { reauth: false } );
			await refresh();
		} catch ( error ) {
			setActionError( errorText( error ) );
		} finally {
			setBusy( false );
		}
	}

	const showSearch = wpcom.length + selfHosted.length > 8;
	const query = showSearch ? search.trim().toLowerCase() : '';
	const matches = ( site: Site ) =>
		`${ site.name } ${ siteHost( site ) }`.toLowerCase().includes( query );
	const sections = [
		{ title: 'WordPress.com', data: wpcom.filter( matches ) },
		{ title: 'Self-hosted', data: selfHosted.filter( matches ) },
	];
	const reauth = expired || route.params?.reauth;

	return (
		<SafeAreaView edges={ [ 'bottom', 'left', 'right' ] } style={ styles.page }>
			<SectionList< Site >
				sections={ sections }
				keyExtractor={ ( site ) => ( 'provider' in site ? `wpcom:${ site.id }` : site.origin ) }
				refreshing={ loading }
				onRefresh={ () => {
					if ( ! busy ) void refresh();
				} }
				keyboardShouldPersistTaps="handled"
				stickySectionHeadersEnabled={ false }
				ListHeaderComponent={
					<View style={ styles.padded }>
						<Label style={ styles.heading }>Your live sites</Label>
						<Label>Manage your WordPress sites in natural language.</Label>
						{ showSearch && (
							<Field
								accessibilityLabel="Search sites"
								placeholder="Search sites"
								value={ search }
								onChangeText={ setSearch }
								autoCorrect={ false }
							/>
						) }
					</View>
				}
				renderSectionHeader={ ( { section } ) => (
					<View style={ styles.padded }>
						<Label style={ styles.title }>{ section.title }</Label>
						{ section.title === 'WordPress.com' ? (
							<>
								{ !! wpcomError && <Issue text={ wpcomError } /> }
								{ !! actionError && <Issue text={ actionError } /> }
								{ ( ! connected || reauth ) && (
									<Action
										title={ reauth ? 'Sign in again' : 'Sign in with WordPress.com' }
										disabled={ loading || busy }
										onPress={ () => changeAccount( false ) }
									/>
								) }
								{ connected && (
									<Action
										secondary
										title="Sign out of WordPress.com"
										disabled={ loading || busy }
										onPress={ () => changeAccount( true ) }
									/>
								) }
								{ connected && ! loading && ! wpcomError && ! wpcom.length && (
									<Label>No active sites found.</Label>
								) }
							</>
						) : (
							<>
								{ !! selfHostedError && <Issue text={ selfHostedError } /> }
								<Action
									secondary
									title="Add a self-hosted site"
									disabled={ busy }
									onPress={ () => navigation.navigate( 'AddSite' ) }
								/>
							</>
						) }
					</View>
				) }
				ListFooterComponent={
					!! query && sections.every( ( { data } ) => ! data.length ) ? (
						<View style={ styles.padded }>
							<Label>No matching sites.</Label>
						</View>
					) : undefined
				}
				renderItem={ ( { item } ) => (
					<Pressable
						accessibilityRole="button"
						disabled={ busy }
						onPress={ () => navigation.navigate( 'Site', { site: item } ) }
						style={ ( { pressed } ) => [
							styles.row,
							{
								backgroundColor: colors.card,
								borderColor: colors.border,
								opacity: pressed ? 0.6 : 1,
							},
						] }
					>
						<AgentIcon name={ item.name } uri={ item.iconUrl } />
						<View style={ styles.grow }>
							<Label style={ styles.title }>{ item.name }</Label>
							{ !! siteHost( item ) && <Label>{ siteHost( item ) }</Label> }
						</View>
					</Pressable>
				) }
			/>
		</SafeAreaView>
	);
}
