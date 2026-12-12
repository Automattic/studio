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
import { getMessages, type Message } from '../lib/conversations';
import { getCredentials } from '../lib/storage';
import { errorText, Field, Issue, Label, sourceLabel, styles } from '../ui';

const pageSize = 50;
const markdownRules = { image: () => null }; // Don’t automatically load remote images from a chat.

export function ThreadScreen( { route }: NativeStackScreenProps< Routes, 'Thread' > ) {
	const { site, session } = route.params;
	const platform = session?.metadata?.platform;
	const sessionId = session?.session_id;
	const { colors } = useTheme();
	const headerHeight = useHeaderHeight();
	const contextId = useRef( sessionId );
	// An inverted list keeps the composer beside the newest messages, including during streaming.
	const [ messages, setMessages ] = useState< Message[] >( [] );
	const [ cursor, setCursor ] = useState(
		Math.max( 0, ( session?.message_count ?? 0 ) - pageSize )
	);
	const [ ready, setReady ] = useState( ! sessionId );
	const [ loading, setLoading ] = useState( !! sessionId );
	const [ sending, setSending ] = useState( false );
	const [ draft, setDraft ] = useState( '' );
	const [ error, setError ] = useState( '' );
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
			if ( ! sessionId || request.current ) return;
			const controller = new AbortController();
			const { signal } = controller;
			request.current = controller;
			setLoading( true );
			setError( '' );
			try {
				const credentials = await getCredentials( site.origin );
				const page = await getMessages(
					{ origin: site.origin, credentials, signal },
					sessionId,
					offset,
					limit
				);
				if ( signal.aborted ) return;
				const newestFirst = page.reverse();
				setMessages( ( existing ) => {
					const ids = new Set( existing.map( ( { id } ) => String( id ) ) );
					return [ ...existing, ...newestFirst.filter( ( { id } ) => ! ids.has( String( id ) ) ) ];
				} );
				setCursor( offset );
				setReady( true );
			} catch ( err ) {
				if ( ! signal.aborted ) setError( errorText( err ) );
			} finally {
				if ( ! signal.aborted ) {
					request.current = null;
					setLoading( false );
				}
			}
		},
		[ sessionId, site.origin ]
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

	async function send() {
		const text = draft.trim();
		if ( platform || ! ready || ! text || turn.current ) return;
		const controller = new AbortController();
		turn.current = controller;
		const { signal } = controller;
		setSending( true );
		setError( '' );
		const assistantId = randomUUID();
		try {
			const [ { card }, credentials ] = await Promise.all( [
				getCard( site, signal ),
				getCredentials( site.origin ),
			] );
			if ( signal.aborted ) return;
			setDraft( '' );
			setMessages( ( existing ) => [
				{
					id: randomUUID(),
					role: 'user',
					content: text,
					metadata: { author_display_name: credentials.user_login },
				},
				...existing,
			] );
			list.current?.scrollToOffset( { offset: 0, animated: true } );
			await sendTurn( {
				endpoint: card.url,
				credentials,
				text,
				contextId: contextId.current,
				signal,
				onContext: ( id ) => {
					contextId.current = id;
				},
				onReply: ( content ) => {
					if ( signal.aborted || ! content ) return;
					setMessages( ( existing ) => [
						{ id: assistantId, role: 'assistant', content },
						...existing.filter( ( { id } ) => id !== assistantId ),
					] );
				},
			} );
		} catch ( err ) {
			if ( ! signal.aborted ) setError( errorText( err ) );
		} finally {
			if ( ! signal.aborted ) {
				turn.current = null;
				setSending( false );
			}
		}
	}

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
							loading ? (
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
										body: { color: colors.text, fontSize: 16 },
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
					{ !! error && <Issue text={ error } /> }
					{ sending && <ActivityIndicator accessibilityLabel="Agent is replying" /> }
					{ platform ? (
						<Label>Recorded from { sourceLabel( platform ) }, read-only here</Label>
					) : (
						ready && (
							<View style={ local.composer }>
								<Field
									accessibilityLabel="Message composer"
									placeholder="Message the agent…"
									style={ local.input }
									value={ draft }
									onChangeText={ setDraft }
									editable={ ! sending }
									multiline
								/>
								<Button title="Send" onPress={ send } disabled={ sending || ! draft.trim() } />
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
		marginHorizontal: 16,
		marginVertical: 5,
		paddingHorizontal: 12,
		paddingVertical: 4,
		borderRadius: 12,
		borderWidth: StyleSheet.hairlineWidth,
		maxWidth: '90%',
	},
	user: { alignSelf: 'flex-end' },
	assistant: { alignSelf: 'flex-start' },
	author: { fontSize: 13, fontWeight: '600', paddingTop: 4 },
	composer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
	input: { flex: 1, maxHeight: 140 },
} );
