import { useHeaderHeight } from '@react-navigation/elements';
import { useFocusEffect, useTheme } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
	ActivityIndicator,
	AppState,
	Button,
	FlatList,
	KeyboardAvoidingView,
	Linking,
	Platform,
	Pressable,
	StyleSheet,
	View,
} from 'react-native';
import Markdown from 'react-native-markdown-display';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { SiteConversation } from '@studio/providers/types';
import type { Routes } from '../../App';
import { Question } from '../Question';
import { markRead } from '../lib/reads';
import { botNames, readConversation, sendMessage, startThread, type Place } from '../lib/site';
import { chatTitle } from '../lib/time';
import { SignInAgainError } from '../lib/wpcom-account';
import { radius, space, type } from '../theme';
import { Action, errorText, Field, Issue, Label, styles } from '../ui';

export type Message = SiteConversation[ 'messages' ][ number ];

const markdownRules = { image: () => null }; // Don’t automatically load remote images from a chat.
const POLL_MS = 4_000;

export function ConversationScreen( {
	route,
	navigation,
}: NativeStackScreenProps< Routes, 'Conversation' > ) {
	const { site, kind, firstPrompt, isThread } = route.params;
	const [ id ] = useState( () => route.params.id ?? randomUUID() );
	const place = useMemo< Place >( () => ( { kind, id } ), [ kind, id ] );
	const { colors } = useTheme();
	const headerHeight = useHeaderHeight();
	const [ data, setData ] = useState< SiteConversation | undefined >(
		route.params.id ? undefined : { id, messages: [] }
	);
	const [ older, setOlder ] = useState< Message[] >( [] );
	const [ earlier, setEarlier ] = useState< number >();
	const [ loadingOlder, setLoadingOlder ] = useState( false );
	// Written here and not in what the site returned yet.
	const [ sent, setSent ] = useState< Message[] >( [] );
	const [ sending, setSending ] = useState( false );
	const [ draft, setDraft ] = useState( '' );
	const [ error, setError ] = useState< unknown >();
	const [ opening, setOpening ] = useState< string >();
	const [ bots, setBots ] = useState< Record< string, string > >( {} );
	const mounted = useRef( true );
	const busy = useRef( false );
	const reading = useRef( false );
	// A chat the site doesn't have until its first message is answered.
	const unsaved = useRef( ! route.params.id );
	const list = useRef< FlatList< Message > >( null );
	useEffect( () => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, [] );

	const saved = useRef( new Set< string >() );
	const refresh = useCallback( async () => {
		if ( reading.current || ( unsaved.current && ! busy.current ) ) return;
		reading.current = true;
		try {
			const next = await readConversation( site, place );
			if ( ! mounted.current ) return;
			unsaved.current = false;
			setData( next );
			setEarlier( ( current ) => current ?? next.earlier ?? 0 );
			saved.current = new Set( next.messages.map( ( { text } ) => text ) );
			setSent( ( messages ) => messages.filter( ( { text } ) => ! saved.current.has( text ) ) );
			setError( undefined );
			if ( next.updatedAt ) void markRead( site, id, next.updatedAt );
		} catch ( err ) {
			if ( mounted.current && ! unsaved.current ) setError( err );
		} finally {
			reading.current = false;
		}
	}, [ site, place, id ] );

	useEffect( () => {
		// Without names, a bot's id says who wrote.
		botNames( site ).then(
			( names ) => mounted.current && setBots( names ),
			() => undefined
		);
	}, [ site ] );

	// Others write here too, and answers arrive in their own time.
	useFocusEffect(
		useCallback( () => {
			void refresh();
			const timer = setInterval( () => {
				if ( AppState.currentState === 'active' ) void refresh();
			}, POLL_MS );
			const active = AppState.addEventListener( 'change', ( state ) => {
				if ( state === 'active' ) void refresh();
			} );
			return () => {
				clearInterval( timer );
				active.remove();
			};
		}, [ refresh ] )
	);

	const loadOlder = async () => {
		if ( ! earlier || loadingOlder ) return;
		setLoadingOlder( true );
		try {
			const page = await readConversation( site, place, earlier );
			if ( ! mounted.current ) return;
			setOlder( ( messages ) => [ ...page.messages, ...messages ] );
			setEarlier( page.earlier ?? 0 );
		} catch ( err ) {
			if ( mounted.current ) setError( err );
		} finally {
			if ( mounted.current ) setLoadingOlder( false );
		}
	};

	const send = useCallback(
		async ( text: string, asked?: Message ) => {
			if ( ! text || busy.current ) return false;
			busy.current = true;
			setSending( true );
			setError( undefined );
			const message: Message = { id: randomUUID(), role: 'user', text };
			setSent( ( messages ) => [ ...messages, message ] );
			list.current?.scrollToOffset( { offset: 0, animated: true } );
			try {
				await sendMessage(
					site,
					place,
					text,
					asked && { messageId: asked.id, taskId: asked.question?.taskId }
				);
				unsaved.current = false;
				await refresh();
				return true;
			} catch ( err ) {
				// The connection can end while the agent works, after the site took the message.
				await refresh();
				if ( saved.current.has( text ) ) return true;
				if ( mounted.current ) {
					setSent( ( messages ) => messages.filter( ( item ) => item !== message ) );
					setError( err );
				}
				return false;
			} finally {
				busy.current = false;
				if ( mounted.current ) setSending( false );
			}
		},
		[ site, place, refresh ]
	);

	const submit = async () => {
		const text = draft.trim();
		if ( ! text ) return;
		setDraft( '' );
		if ( ! ( await send( text ) ) && mounted.current ) {
			setDraft( ( current ) => current || text );
		}
	};

	const prompted = useRef( false );
	useEffect( () => {
		if ( ! firstPrompt || prompted.current ) return;
		prompted.current = true;
		void send( firstPrompt ).then( ( done ) => {
			if ( ! done && mounted.current ) setDraft( firstPrompt );
		} );
	}, [ firstPrompt, send ] );

	const openThread = async ( message: Message ) => {
		if ( opening ) return;
		setOpening( message.id );
		try {
			const thread = message.thread ?? ( await startThread( site, id, message.id ) );
			navigation.push( 'Conversation', {
				site,
				kind: 'channel',
				id: thread.id,
				title: thread.title || chatTitle( message.text ) || 'Thread',
				isThread: true,
			} );
		} catch ( err ) {
			setError( err );
		} finally {
			if ( mounted.current ) setOpening( undefined );
		}
	};

	// Newest first: the inverted list keeps the composer beside the newest messages.
	const messages = useMemo( () => {
		const seen = new Set< string >();
		return [ ...older, ...( data?.messages ?? [] ), ...sent ]
			.filter( ( message ) => ! seen.has( message.id ) && seen.add( message.id ) )
			.reverse();
	}, [ older, data, sent ] );
	const working = !! data?.activeAgents?.length || ( kind === 'chat' && sending );
	const needsSignIn = error instanceof SignInAgainError;
	const canThread = kind === 'channel' && ! isThread;

	return (
		<SafeAreaView edges={ [ 'bottom', 'left', 'right' ] } style={ styles.page }>
			<KeyboardAvoidingView
				style={ styles.grow }
				behavior={ Platform.OS === 'ios' ? 'padding' : undefined }
				keyboardVerticalOffset={ headerHeight }
			>
				{ ! data ? (
					<View style={ [ styles.grow, styles.padded ] }>
						{ error ? <Button title="Try again" onPress={ refresh } /> : <ActivityIndicator /> }
					</View>
				) : (
					<FlatList
						ref={ list }
						inverted
						data={ messages }
						keyExtractor={ ( message ) => message.id }
						onEndReached={ loadOlder }
						onEndReachedThreshold={ 0.25 }
						keyboardShouldPersistTaps="handled"
						ListFooterComponent={ loadingOlder ? <ActivityIndicator /> : undefined }
						renderItem={ ( { item } ) => {
							const mine =
								item.role === 'user' &&
								( ! data.viewer || data.viewer === `user:${ item.authorId }` );
							return (
								<View
									style={ [
										local.message,
										mine || sent.includes( item ) ? local.mine : local.theirs,
										{ backgroundColor: colors.card, borderColor: colors.border },
									] }
								>
									{ !! ( item.author || item.agent ) && (
										<Label style={ local.author }>
											{ item.author || bots[ item.agent! ] || item.agent }
										</Label>
									) }
									{ !! item.text && ! item.question && (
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
												paragraph: { flexDirection: 'column', alignItems: 'stretch' },
											} }
										>
											{ item.text }
										</Markdown>
									) }
									{ item.question && (
										<Question
											question={ item.question }
											disabled={ sending }
											onAnswer={ ( text ) => send( text, item ) }
										/>
									) }
									{ item.files?.map( ( file ) => (
										<Pressable
											key={ file.url }
											accessibilityRole="link"
											onPress={ () => void Linking.openURL( file.url ) }
											style={ local.action }
										>
											<Label style={ { color: colors.primary } }>{ file.filename }</Label>
										</Pressable>
									) ) }
									{ canThread && ! sent.includes( item ) && (
										<Pressable
											accessibilityRole="button"
											disabled={ !! opening }
											onPress={ () => openThread( item ) }
											style={ local.action }
										>
											<Label style={ { color: colors.primary, fontSize: type.small } }>
												{ opening === item.id
													? 'Opening…'
													: ! item.thread
													? 'Reply in thread'
													: item.thread.messageCount > 1
													? `Open thread · ${ item.thread.messageCount - 1 } ${
															item.thread.messageCount === 2 ? 'reply' : 'replies'
													  }`
													: 'Open thread' }
											</Label>
										</Pressable>
									) }
								</View>
							);
						} }
					/>
				) }
				<View style={ [ styles.padded, { backgroundColor: colors.card } ] }>
					{ !! error && <Issue text={ errorText( error ) } /> }
					{ working && (
						<View style={ local.working }>
							<ActivityIndicator accessibilityLabel="Agent is replying" />
							<Label style={ { fontSize: type.small } }>Working…</Label>
						</View>
					) }
					{ needsSignIn ? (
						<Action
							title="Sign in again"
							onPress={ () => navigation.popTo( 'Sites', { reauth: true } ) }
						/>
					) : (
						data && (
							<View style={ [ styles.composer, local.composer, { borderColor: colors.border } ] }>
								<Field
									accessibilityLabel="Message composer"
									placeholder={ isThread ? 'Reply…' : 'Message…' }
									style={ [ styles.composerInput, styles.grow ] }
									value={ draft }
									onChangeText={ setDraft }
									multiline
								/>
								<Action title="Send" onPress={ submit } disabled={ sending || ! draft.trim() } />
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
		borderRadius: radius.control,
		borderWidth: StyleSheet.hairlineWidth,
		maxWidth: '90%',
	},
	mine: { alignSelf: 'flex-end' },
	theirs: { alignSelf: 'flex-start' },
	author: { fontSize: type.small, fontWeight: '600', paddingTop: space.xs },
	action: { minHeight: 36, justifyContent: 'center' },
	working: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
	composer: { flexDirection: 'row', alignItems: 'center' },
} );
