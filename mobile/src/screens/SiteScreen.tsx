import { useFocusEffect, useTheme } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, SectionList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Routes } from '../../App';
import { getCard, type AgentCard } from '../lib/agent-card';
import { isUnread, loadReads, type Reads } from '../lib/reads';
import { listChannels, listChats, openChannel, type Place, type Site } from '../lib/site';
import { removeSite } from '../lib/storage';
import { chatTitle, relativeTime } from '../lib/time';
import { SignInAgainError } from '../lib/wpcom-account';
import { space, type } from '../theme';
import { Action, AgentIcon, errorText, Field, Issue, Label, styles } from '../ui';

type Row = {
	key: string;
	title: string;
	kind: Place[ 'kind' ];
	// None for a channel nobody opened yet.
	id?: string | null;
	channelId?: string;
	isThread?: boolean;
	updatedAt?: string | null;
};

async function loadRows( site: Site ) {
	const [ listed, chats ] = await Promise.all( [ listChannels( site ), listChats( site ) ] );
	const channels = ( listed?.channels ?? [] ).flatMap( ( channel ): Row[] => [
		{
			key: `channel:${ channel.id }`,
			title: channel.direct ? channel.name : `# ${ channel.name }`,
			kind: 'channel',
			id: channel.mainConversationId,
			channelId: channel.id,
			updatedAt: channel.mainActivityAt,
		},
		...channel.threads.map(
			( thread ): Row => ( {
				key: `thread:${ thread.id }`,
				title: thread.title || 'Thread',
				kind: 'channel',
				id: thread.id,
				isThread: true,
				updatedAt: thread.updatedAt,
			} )
		),
	] );
	return {
		channels,
		chats: chats.map(
			( chat ): Row => ( {
				key: `chat:${ chat.id }`,
				title: chat.title || 'Chat',
				kind: 'chat',
				id: chat.id,
				updatedAt: chat.updatedAt,
			} )
		),
	};
}

export function SiteScreen( { route, navigation }: NativeStackScreenProps< Routes, 'Site' > ) {
	const { site } = route.params;
	const wpcom = 'provider' in site ? site : null;
	const { colors } = useTheme();
	const [ card, setCard ] = useState< AgentCard >();
	const [ rows, setRows ] = useState< Awaited< ReturnType< typeof loadRows > > >();
	const [ reads, setReads ] = useState< Reads >( {} );
	const [ opening, setOpening ] = useState( false );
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
			} else {
				const result = await getCard( site, signal );
				if ( signal.aborted ) return;
				setCard( result );
			}
			const [ next, read ] = await Promise.all( [ loadRows( site ), loadReads( site ) ] );
			if ( signal.aborted ) return;
			setRows( next );
			setReads( read );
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
		navigation.push( 'Conversation', {
			site,
			kind: 'chat',
			title: chatTitle( firstPrompt ),
			firstPrompt,
		} );
	}

	async function open( { title, kind, id, channelId, isThread }: Row ) {
		if ( opening ) return;
		setOpening( true );
		try {
			navigation.push( 'Conversation', {
				site,
				kind,
				id: id ?? ( channelId && ( await openChannel( site, channelId ) ) ) ?? undefined,
				title,
				isThread,
			} );
		} catch ( err ) {
			setError( err );
		} finally {
			setOpening( false );
		}
	}

	return (
		<SafeAreaView edges={ [ 'bottom', 'left', 'right' ] } style={ styles.page }>
			<SectionList
				sections={ [
					...( rows?.channels.length ? [ { title: 'Channels', data: rows.channels } ] : [] ),
					...( rows?.chats.length ? [ { title: 'Your chats', data: rows.chats } ] : [] ),
				] }
				keyExtractor={ ( { key } ) => key }
				stickySectionHeadersEnabled={ false }
				renderSectionHeader={ ( { section } ) => (
					<View style={ styles.padded }>
						<Label style={ styles.title }>{ section.title }</Label>
					</View>
				) }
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
				renderItem={ ( { item } ) => {
					const unread = isUnread( reads, item.id, item.updatedAt );
					return (
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={ unread ? `${ item.title }, unread` : item.title }
							disabled={ removing || needsSignIn || opening }
							onPress={ () => open( item ) }
							style={ ( { pressed } ) => [
								styles.row,
								{
									backgroundColor: colors.card,
									borderColor: colors.border,
									opacity: pressed ? 0.6 : 1,
								},
								item.isThread && { paddingLeft: space.xl * 2 },
							] }
						>
							<View style={ styles.grow }>
								<Label
									style={ item.isThread ? unread && { fontWeight: '600' } : styles.title }
									numberOfLines={ 1 }
								>
									{ item.title }
								</Label>
								<Label style={ { fontSize: type.small } }>{ relativeTime( item.updatedAt ) }</Label>
							</View>
							{ unread && (
								<View
									style={ {
										width: 10,
										height: 10,
										borderRadius: 5,
										backgroundColor: colors.primary,
									} }
								/>
							) }
						</Pressable>
					);
				} }
			/>
		</SafeAreaView>
	);
}
