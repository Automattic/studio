import { useFocusEffect, useTheme } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Routes } from '../../App';
import { getCard, type AgentCard } from '../lib/agent-card';
import { chatIndexFor, chatTitle, type ChatRow } from '../lib/chat-index';
import { removeSite } from '../lib/storage';
import { SignInAgainError, wpcomAuthorization } from '../lib/wpcom-account';
import { Action, AgentIcon, errorText, Field, Issue, Label, sourceLabel, styles } from '../ui';

function relativeTime( value: string ) {
	const timestamp = Date.parse( value.includes( ' ' ) ? value.replace( ' ', 'T' ) + 'Z' : value );
	if ( ! Number.isFinite( timestamp ) ) return '';
	const elapsed = Math.max( 0, Math.floor( ( Date.now() - timestamp ) / 60000 ) );
	if ( elapsed === 0 ) return 'Just now';
	if ( elapsed < 60 ) return `${ elapsed }m ago`;
	if ( elapsed < 1440 ) return `${ Math.floor( elapsed / 60 ) }h ago`;
	return `${ Math.floor( elapsed / 1440 ) }d ago`;
}

export function SiteScreen( { route, navigation }: NativeStackScreenProps< Routes, 'Site' > ) {
	const { site } = route.params;
	const wpcom = 'provider' in site ? site : null;
	const { colors } = useTheme();
	const [ card, setCard ] = useState< AgentCard >();
	const [ chats, setChats ] = useState< ChatRow[] >( [] );
	const [ error, setError ] = useState< unknown >();
	const [ loading, setLoading ] = useState( true );
	const [ removing, setRemoving ] = useState( false );
	const [ draft, setDraft ] = useState( '' );
	const request = useRef< AbortController | null >( null );
	const agent = wpcom ? wpcom.agent : card;

	const refresh = useCallback( async () => {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		const { signal } = controller;
		setLoading( true );
		setError( undefined );
		try {
			if ( 'provider' in site ) {
				if ( ! site.agent ) return;
				await wpcomAuthorization( site.accountId );
			} else {
				const result = await getCard( site, signal );
				if ( signal.aborted ) return;
				setCard( result.card );
			}
			const rows = await chatIndexFor( site ).list( signal );
			if ( ! signal.aborted ) setChats( rows );
		} catch ( err ) {
			if ( ! signal.aborted ) setError( err );
		} finally {
			if ( ! signal.aborted ) setLoading( false );
		}
	}, [ site ] );

	useFocusEffect(
		useCallback( () => {
			void refresh();
			return () => request.current?.abort();
		}, [ refresh ] )
	);

	function confirmRemove() {
		if ( 'provider' in site ) return;
		Alert.alert(
			'Remove site?',
			'This deletes the saved sign-in from this device. Your chats remain on the site.',
			[
				{ text: 'Cancel', style: 'cancel' },
				{
					text: 'Remove',
					style: 'destructive',
					onPress: async () => {
						setRemoving( true );
						try {
							await removeSite( site.origin );
							navigation.goBack();
						} catch {
							setError( new Error( 'Could not remove the site.' ) );
							setRemoving( false );
						}
					},
				},
			]
		);
	}

	const needsSignIn = error instanceof SignInAgainError;
	function startChat() {
		const firstPrompt = draft.trim();
		if ( ! firstPrompt || ! agent || removing || needsSignIn ) return;
		setDraft( '' );
		navigation.push( 'Thread', { site, title: chatTitle( firstPrompt ), firstPrompt } );
	}

	return (
		<SafeAreaView edges={ [ 'bottom', 'left', 'right' ] } style={ styles.page }>
			<FlatList
				data={ chats }
				keyExtractor={ ( { contextId } ) => contextId }
				refreshing={ loading }
				onRefresh={ refresh }
				keyboardShouldPersistTaps="handled"
				ListHeaderComponent={
					<View style={ styles.padded }>
						<View style={ [ styles.row, { borderColor: colors.border, paddingHorizontal: 0 } ] }>
							<AgentIcon name={ agent?.name ?? site.name } uri={ agent?.iconUrl ?? site.iconUrl } />
							<View style={ styles.grow }>
								<Label style={ styles.heading }>{ agent?.name ?? site.name }</Label>
								{ !! card?.description && <Label>{ card.description }</Label> }
							</View>
						</View>
						{ wpcom && ! agent && <Label>This site has no agent yet.</Label> }
						{ !! error && <Issue text={ errorText( error ) } /> }
						{ needsSignIn ? (
							<Action
								title="Sign in again"
								onPress={ () => navigation.popTo( 'Sites', { reauth: true } ) }
							/>
						) : (
							agent && (
								<>
									<View
										style={ [
											styles.composer,
											{ backgroundColor: colors.card, borderColor: colors.border },
										] }
									>
										<Field
											accessibilityLabel="New chat composer"
											placeholder="What would you like to do on this site?"
											value={ draft }
											onChangeText={ setDraft }
											multiline
											style={ styles.composerInput }
										/>
										<Action
											title="New chat"
											onPress={ startChat }
											disabled={ ! draft.trim() || removing }
										/>
									</View>
									<Label style={ styles.title }>Chats</Label>
								</>
							)
						) }
					</View>
				}
				ListEmptyComponent={
					! loading && ! error && agent ? (
						<View style={ styles.padded }>
							<Label>No chats yet.</Label>
						</View>
					) : undefined
				}
				ListFooterComponent={
					! wpcom ? (
						<View style={ styles.padded }>
							<Action
								secondary
								title="Remove site"
								disabled={ removing }
								onPress={ confirmRemove }
							/>
						</View>
					) : undefined
				}
				renderItem={ ( { item: { session, title, contextId, lastActivity } } ) => (
					<Pressable
						accessibilityRole="button"
						disabled={ removing || needsSignIn }
						onPress={ () =>
							navigation.push( 'Thread', { site, session, contextId, title: title || 'Chat' } )
						}
						style={ ( { pressed } ) => [
							styles.row,
							{
								backgroundColor: colors.card,
								borderColor: colors.border,
								opacity: pressed ? 0.6 : 1,
							},
						] }
					>
						<View style={ styles.grow }>
							<Label style={ styles.title } numberOfLines={ 1 }>
								{ title || 'Chat' }
							</Label>
							<Label>
								{ [
									session && sourceLabel( session.metadata?.platform ),
									relativeTime( lastActivity ),
								]
									.filter( Boolean )
									.join( ' · ' ) }
							</Label>
						</View>
					</Pressable>
				) }
			/>
		</SafeAreaView>
	);
}
