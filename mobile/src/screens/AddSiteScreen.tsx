import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { openAuthSessionAsync } from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import {
	ActivityIndicator,
	Button,
	KeyboardAvoidingView,
	Platform,
	ScrollView,
	View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Routes } from '../../App';
import { discoverSite } from '../lib/agent-card';
import { authRedirect, authorizationUrl, credentials, parseAuthRedirect } from '../lib/auth';
import { saveSite } from '../lib/storage';
import { AgentIcon, errorText, Field, host, Issue, Label, styles } from '../ui';

const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

export function AddSiteScreen( { navigation }: NativeStackScreenProps< Routes, 'AddSite' > ) {
	const [ value, setValue ] = useState( '' );
	const [ preview, setPreview ] = useState< Awaited< ReturnType< typeof discoverSite > > >();
	const [ manual, setManual ] = useState( inExpoGo );
	const [ username, setUsername ] = useState( '' );
	const [ password, setPassword ] = useState( '' );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const request = useRef< AbortController | null >( null );
	useEffect( () => () => request.current?.abort(), [] );

	async function discover() {
		const controller = new AbortController();
		request.current = controller;
		setBusy( true );
		setError( '' );
		try {
			setPreview( await discoverSite( value, controller.signal ) );
		} catch ( err ) {
			if ( ! controller.signal.aborted ) setError( errorText( err ) );
		} finally {
			if ( ! controller.signal.aborted ) setBusy( false );
		}
	}

	async function signIn( withBrowser: boolean ) {
		if ( ! preview ) return;
		setBusy( true );
		setError( '' );
		try {
			let secret;
			if ( withBrowser ) {
				// Never surface a native browser error or the raw credential-bearing callback.
				const result = await openAuthSessionAsync(
					authorizationUrl( preview.site.origin ),
					authRedirect
				).catch( () => null );
				if ( ! result ) {
					setError(
						'Could not open WordPress sign-in. Try entering an application password manually.'
					);
					return;
				}
				if ( result.type !== 'success' ) {
					setError( 'WordPress sign-in was canceled.' );
					return;
				}
				const redirect = ( () => {
					try {
						return parseAuthRedirect( result.url, preview.site.origin );
					} catch {
						return null;
					}
				} )();
				if ( ! redirect ) {
					setError( 'WordPress returned an invalid sign-in for this site.' );
					return;
				}
				if ( redirect.status === 'rejected' ) {
					setError( 'WordPress sign-in was declined.' );
					return;
				}
				secret = redirect.credentials;
			} else {
				secret = credentials( username, password );
			}
			await saveSite( preview.site, secret ).catch( () => {
				throw new Error( 'Could not save the site sign-in.' );
			} );
			setPassword( '' );
			navigation.goBack();
		} catch ( err ) {
			setError( errorText( err ) );
		} finally {
			setBusy( false );
		}
	}

	return (
		<SafeAreaView edges={ [ 'bottom', 'left', 'right' ] } style={ styles.page }>
			<KeyboardAvoidingView
				style={ styles.grow }
				behavior={ Platform.OS === 'ios' ? 'padding' : undefined }
			>
				<ScrollView contentContainerStyle={ styles.padded } keyboardShouldPersistTaps="handled">
					<Label>WordPress site URL</Label>
					<Field
						accessibilityLabel="WordPress site URL"
						placeholder="https://example.com"
						value={ value }
						keyboardType="url"
						autoCapitalize="none"
						autoCorrect={ false }
						editable={ ! busy }
						onChangeText={ ( text ) => {
							setValue( text );
							setPreview( undefined );
							setError( '' );
							setPassword( '' );
						} }
					/>
					{ ! preview ? (
						<Button title="Find agent" disabled={ busy || ! value.trim() } onPress={ discover } />
					) : (
						<>
							<View style={ styles.row }>
								<AgentIcon name={ preview.site.name } uri={ preview.site.iconUrl } />
								<View style={ styles.grow }>
									<Label style={ styles.title }>{ preview.site.name }</Label>
									<Label>{ host( preview.site.origin ) }</Label>
								</View>
							</View>
							<Label>{ preview.card.description }</Label>
							{ preview.site.origin.startsWith( 'http:' ) && (
								<Label>Development only: HTTP sends your application password unencrypted.</Label>
							) }
							{ inExpoGo ? (
								<Label>
									Browser sign-in needs a development build. Use an application password in Expo Go.
								</Label>
							) : (
								<>
									<Button
										title="Sign in with WordPress"
										disabled={ busy }
										onPress={ () => signIn( true ) }
									/>
									<Button
										title={
											manual ? 'Hide manual sign-in' : 'Enter an application password manually'
										}
										disabled={ busy }
										onPress={ () => {
											setManual( ! manual );
											setPassword( '' );
										} }
									/>
								</>
							) }
							{ manual && (
								<>
									<Field
										accessibilityLabel="WordPress username"
										placeholder="WordPress username"
										value={ username }
										autoCapitalize="none"
										autoCorrect={ false }
										editable={ ! busy }
										onChangeText={ setUsername }
									/>
									<Field
										accessibilityLabel="Application password"
										placeholder="Application password"
										value={ password }
										secureTextEntry
										autoCapitalize="none"
										autoCorrect={ false }
										editable={ ! busy }
										onChangeText={ setPassword }
									/>
									<Button
										title="Connect site"
										disabled={ busy }
										onPress={ () => signIn( false ) }
									/>
								</>
							) }
						</>
					) }
					{ busy && <ActivityIndicator /> }
					{ !! error && <Issue text={ error } /> }
				</ScrollView>
			</KeyboardAvoidingView>
		</SafeAreaView>
	);
}
