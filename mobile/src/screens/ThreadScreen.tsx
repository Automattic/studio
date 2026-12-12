import { useTheme } from '@react-navigation/native';
import { useHeaderHeight } from '@react-navigation/elements';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
	ActivityIndicator,
	Button,
	FlatList,
	KeyboardAvoidingView,
	Platform,
	StyleSheet,
	View,
} from 'react-native';
import Markdown from 'react-native-markdown-display';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Routes } from '../../App';
import { sendTurn } from '../lib/a2a';
import { getCard } from '../lib/agent-card';
import { basicAuth } from '../lib/auth';
import { chatIndexFor } from '../lib/chat-index';
import { getMessages, type Message } from '../lib/conversations';
import { getCredentials } from '../lib/storage';
import { SignInAgainError, throwOnWpcomAuthError, wpcomAuthorization } from '../lib/wpcom-account';
import { space, type } from '../theme';
import { Action, errorText, Field, Issue, Label, sourceLabel, styles } from '../ui';

const pageSize = 50;
const markdownRules = { image: () => null }; // Don’t automatically load remote images from a chat.

export function ThreadScreen( { route, navigation }: NativeStackScreenProps< Routes, 'Thread' > ) {
	const { site, session, firstPrompt } = route.params;
	const platform = session?.metadata?.platform;
	const sessionId = session?.session_id;
	const origin = 'provider' in site ? undefined : site.origin;
	const { colors } = useTheme();
	const headerHeight = useHeaderHeight();
	const contextId = useRef( route.params.contextId ?? sessionId );
	const pendingPrompt = useRef( firstPrompt );
	// An inverted list keeps the composer beside the newest messages, including during streaming.
	const [ messages, setMessages ] = useState< Message[] >( [] );
	const [ cursor, setCursor ] = useState(
		Math.max( 0, ( session?.message_count ?? 0 ) - pageSize )
	);
	const [ ready, setReady ] = useState( ! sessionId );
	const [ loading, setLoading ] = useState( !! sessionId );
	const [ sending, setSending ] = useState( false );
	const [ draft, setDraft ] = useState( firstPrompt ?? '' );
	const [ error, setError ] = useState< unknown >();
	const request = useRef< AbortController | null >( null );
	const turn = useRef< AbortController | null >( null );
	const list = useRef< FlatList< Message > >( null );

	useEffect(
		() => () => {
			request.current?.abort();
			turn.current?.abort();
		},
		[]
	);

	const loadPage = useCallback(
		async ( offset: number, limit: number ) => {
			if ( ! origin || ! sessionId || request.current ) return;
			const controller = new AbortController();
			const { signal } = controller;
			request.current = controller;
			setLoading( true );
			setError( undefined );
			try {
				const credentials = await getCredentials( origin );
				const page = await getMessages( { origin, credentials, signal }, sessionId, offset, limit );
				if ( signal.aborted ) return;
				const newestFirst = page.reverse();
				setMessages( ( existing ) => {
					const ids = new Set( existing.map( ( { id } ) => String( id ) ) );
					return [ ...existing, ...newestFirst.filter( ( { id } ) => ! ids.has( String( id ) ) ) ];
				} );
				setCursor( offset );
				setReady( true );
			} catch ( err ) {
				if ( ! signal.aborted ) setError( err );
			} finally {
				if ( ! signal.aborted ) {
					request.current = null;
					setLoading( false );
				}
			}
		},
		[ origin, sessionId ]
	);

	useEffect( () => {
		if ( sessionId )
			void loadPage( Math.max( 0, ( session?.message_count ?? 0 ) - pageSize ), pageSize );
		return () => {
			request.current?.abort();
			request.current = null;
		};
	}, [ loadPage, sessionId, session?.message_count ] );

	function loadOlder() {
		if ( ! ready || loading || sending || cursor === 0 ) return;
		const offset = Math.max( 0, cursor - pageSize );
		void loadPage( offset, cursor - offset );
	}

	const send = useCallback(
		async ( text: string ) => {
			if ( platform || ! ready || ! text || turn.current ) return;
			const controller = new AbortController();
			turn.current = controller;
			const { signal } = controller;
			setSending( true );
			setError( undefined );
			const assistantId = randomUUID();
			const wpcom = 'provider' in site;
			const index = chatIndexFor( site );
			let recordedId: string | undefined;
			let indexWrite: Promise< void > | undefined;
			let indexFailed = false;
			function record( id: string ) {
				if ( signal.aborted || id === recordedId ) return;
				contextId.current = id;
				recordedId = id;
				indexWrite = index.recordActivity?.( id, firstPrompt ?? text ).catch( () => {
					indexFailed = true;
				} );
			}
			try {
				let endpoint: string;
				let getAuthorization: () => string | Promise< string >;
				let author: string | undefined;
				if ( wpcom ) {
					if ( ! site.agent ) return;
					endpoint = site.agent.endpoint;
					getAuthorization = () => wpcomAuthorization( site.accountId );
					await getAuthorization();
					// Like desktop, send a client-chosen context for a new WordPress.com chat.
					contextId.current ??= randomUUID();
				} else {
					const [ { card }, credentials ] = await Promise.all( [
						getCard( site, signal ),
						getCredentials( site.origin ),
					] );
					endpoint = card.url;
					getAuthorization = () => basicAuth( credentials );
					author = credentials.user_login;
				}
				if ( signal.aborted ) return;
				setDraft( '' );
				setMessages( ( existing ) => [
					{
						id: randomUUID(),
						role: 'user',
						content: text,
						metadata: { author_display_name: author },
					},
					...existing,
				] );
				list.current?.scrollToOffset( { offset: 0, animated: true } );
				await sendTurn( {
					endpoint,
					getAuthorization,
					text,
					contextId: contextId.current,
					signal,
					onHttpError: wpcom ? throwOnWpcomAuthError : undefined,
					onContext: record,
					onReply: ( content ) => {
						if ( signal.aborted || ! content ) return;
						setMessages( ( existing ) => [
							{ id: assistantId, role: 'assistant', content },
							...existing.filter( ( { id } ) => id !== assistantId ),
						] );
					},
				} );
				if ( contextId.current ) record( contextId.current );
				await indexWrite;
				if ( indexFailed ) throw new Error( 'Could not save this chat to the device’s chat list.' );
			} catch ( err ) {
				if ( ! signal.aborted ) setError( err );
			} finally {
				if ( ! signal.aborted ) {
					turn.current = null;
					setSending( false );
				}
			}
		},
		[ firstPrompt, platform, ready, site ]
	);

	useEffect( () => {
		if ( ! pendingPrompt.current ) return;
		const timer = setTimeout( () => {
			const text = pendingPrompt.current;
			pendingPrompt.current = undefined;
			if ( text ) void send( text );
		}, 0 );
		return () => clearTimeout( timer );
	}, [ send ] );

	const wpcom = 'provider' in site;
	const needsSignIn = error instanceof SignInAgainError;

	return (
		<SafeAreaView edges={ [ 'bottom', 'left', 'right' ] } style={ styles.page }>
			<KeyboardAvoidingView
				style={ styles.grow }
				behavior={ Platform.OS === 'ios' ? 'padding' : undefined }
				keyboardVerticalOffset={ headerHeight }
			>
				{ ! ready ? (
					<View style={ [ styles.grow, styles.padded ] }>
						{ loading ? (
							<ActivityIndicator />
						) : (
							<Button title="Retry loading chat" onPress={ () => loadPage( cursor, pageSize ) } />
						) }
					</View>
				) : (
					<FlatList
						ref={ list }
						inverted
						data={ messages }
						keyExtractor={ ( { id } ) => String( id ) }
						onEndReached={ loadOlder }
						onEndReachedThreshold={ 0.25 }
						keyboardShouldPersistTaps="handled"
						ListFooterComponent={
							wpcom ? undefined : loading ? (
								<ActivityIndicator />
							) : cursor > 0 ? (
								<Button title="Load older messages" onPress={ loadOlder } disabled={ sending } />
							) : undefined
						}
						renderItem={ ( { item } ) => (
							<View
								style={ [
									local.message,
									item.role === 'user' ? local.user : local.assistant,
									{ backgroundColor: colors.card, borderColor: colors.border },
								] }
							>
								{ item.role === 'user' && (
									<Label style={ local.author }>
										{ item.metadata?.author_display_name || 'User' }
									</Label>
								) }
								<Markdown
									rules={ markdownRules }
									onLinkPress={ ( url ) => /^https?:\/\//i.test( url ) }
									style={ {
										body: { color: colors.text, fontSize: type.body },
										link: { color: colors.primary },
										code_inline: { backgroundColor: colors.background },
										code_block: { backgroundColor: colors.background },
										fence: { backgroundColor: colors.background },
										blockquote: { backgroundColor: colors.background },
									} }
								>
									{ item.content }
								</Markdown>
							</View>
						) }
					/>
				) }
				<View style={ [ styles.padded, { backgroundColor: colors.card } ] }>
					{ wpcom && route.params.contextId && (
						<Label>Earlier messages stay with the site's agent</Label>
					) }
					{ !! error && <Issue text={ errorText( error ) } /> }
					{ sending && <ActivityIndicator accessibilityLabel="Agent is replying" /> }
					{ needsSignIn ? (
						<Action
							title="Sign in again"
							onPress={ () => navigation.popTo( 'Sites', { reauth: true } ) }
						/>
					) : platform ? (
						<Label>Recorded from { sourceLabel( platform ) }, read-only here</Label>
					) : (
						ready &&
						( ! wpcom || !! site.agent ) && (
							<View style={ [ styles.composer, local.composer, { borderColor: colors.border } ] }>
								<Field
									accessibilityLabel="Message composer"
									placeholder="Message the agent…"
									style={ [ styles.composerInput, styles.grow ] }
									value={ draft }
									onChangeText={ setDraft }
									editable={ ! sending }
									multiline
								/>
								<Action
									title="Send"
									onPress={ () => send( draft.trim() ) }
									disabled={ sending || ! draft.trim() }
								/>
							</View>
						)
					) }
				</View>
			</KeyboardAvoidingView>
		</SafeAreaView>
	);
}

const local = StyleSheet.create( {
	message: {
		marginHorizontal: space.lg,
		marginVertical: space.xs,
		paddingHorizontal: space.md,
		paddingVertical: space.xs,
		borderRadius: 12,
		borderWidth: StyleSheet.hairlineWidth,
		maxWidth: '90%',
	},
	user: { alignSelf: 'flex-end' },
	assistant: { alignSelf: 'flex-start' },
	author: { fontSize: type.small, fontWeight: '600', paddingTop: space.xs },
	composer: { flexDirection: 'row', alignItems: 'center' },
} );
