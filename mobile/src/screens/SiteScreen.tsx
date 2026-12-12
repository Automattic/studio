import { useFocusEffect, useTheme } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useRef, useState } from 'react';
import { Alert, Button, FlatList, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Routes } from '../../App';
import { getCard, type AgentCard } from '../lib/agent-card';
import { getMessages, listSessions, OutdatedSiteError, type Session } from '../lib/conversations';
import { getCredentials, removeSite } from '../lib/storage';
import { AgentIcon, errorText, Issue, Label, sourceLabel, styles } from '../ui';

function relativeTime( utc: string ) {
	const timestamp = Date.parse( utc.replace( ' ', 'T' ) + 'Z' );
	if ( ! Number.isFinite( timestamp ) ) return '';
	const elapsed = Math.max( 0, Math.floor( ( Date.now() - timestamp ) / 60000 ) );
	if ( elapsed === 0 ) return 'Just now';
	if ( elapsed < 60 ) return `${ elapsed }m ago`;
	if ( elapsed < 1440 ) return `${ Math.floor( elapsed / 60 ) }h ago`;
	return `${ Math.floor( elapsed / 1440 ) }d ago`;
}

export function SiteScreen( { route, navigation }: NativeStackScreenProps< Routes, 'Site' > ) {
	const { site } = route.params;
	const { colors } = useTheme();
	const [ card, setCard ] = useState< AgentCard >();
	const [ chats, setChats ] = useState< { session: Session; title: string }[] >();
	const [ error, setError ] = useState( '' );
	const [ loading, setLoading ] = useState( true );
	const [ removing, setRemoving ] = useState( false );
	const request = useRef< AbortController | null >( null );

	const refresh = useCallback( async () => {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		const { signal } = controller;
		setLoading( true );
		setError( '' );
		try {
			const { card } = await getCard( site, signal );
			if ( signal.aborted ) return;
			setCard( card );
			const access = {
				origin: site.origin,
				credentials: await getCredentials( site.origin ),
				signal,
			};
			const sessions = await listSessions( access );
			const rows = sessions.map( ( session ) => ( {
				session,
				title: session.title?.trim() || session.metadata?.title?.trim() || '',
			} ) );
			if ( signal.aborted ) return;
			setChats( rows );
			// The listing has no message preview. Resolve missing titles with at most four reads in flight.
			const missing = rows.filter( ( { session, title } ) => ! title && session.message_count > 0 );
			await Promise.all(
				Array.from( { length: Math.min( missing.length, 4 ) }, async () => {
					while ( ! signal.aborted && missing.length ) {
						const { session } = missing.shift()!;
						const [ first ] = await getMessages( access, session.session_id, 0, 1 ).catch(
							( err ) => {
								if ( err instanceof OutdatedSiteError ) {
									missing.length = 0;
									if ( ! signal.aborted ) setError( err.message );
								}
								return [];
							}
						);
						if ( ! signal.aborted && first?.content.trim() ) {
							const title = first.content.trim().replace( /\s+/g, ' ' ).slice( 0, 100 );
							setChats(
								( previous ) =>
									previous?.map( ( row ) =>
										row.session.session_id === session.session_id ? { session, title } : row
									)
							);
						}
					}
				} )
			);
		} catch ( err ) {
			if ( ! signal.aborted ) setError( errorText( err ) );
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
							Alert.alert( 'Could not remove the site.' );
							setRemoving( false );
						}
					},
				},
			]
		);
	}

	return (
		<SafeAreaView edges={ [ 'bottom', 'left', 'right' ] } style={ styles.page }>
			<FlatList
				data={ chats }
				keyExtractor={ ( { session } ) => session.session_id }
				refreshing={ loading }
				onRefresh={ refresh }
				ListHeaderComponent={
					<View style={ styles.padded }>
						<View style={ [ styles.row, { borderColor: colors.border, paddingHorizontal: 0 } ] }>
							<AgentIcon name={ card?.name ?? site.name } uri={ card?.iconUrl ?? site.iconUrl } />
							<View style={ styles.grow }>
								<Label style={ styles.title }>{ card?.name ?? site.name }</Label>
								{ !! card?.description && <Label>{ card.description }</Label> }
							</View>
						</View>
						<Button
							title="New chat"
							disabled={ ! card || removing }
							onPress={ () => navigation.push( 'Thread', { site, title: 'New chat' } ) }
						/>
						{ !! error && <Issue text={ error } /> }
					</View>
				}
				ListEmptyComponent={
					! loading && ! error ? (
						<View style={ styles.padded }>
							<Label>No chats yet.</Label>
						</View>
					) : undefined
				}
				ListFooterComponent={
					<View style={ styles.padded }>
						<Button title="Remove site" disabled={ removing } onPress={ confirmRemove } />
					</View>
				}
				renderItem={ ( { item: { session, title } } ) => (
					<Pressable
						accessibilityRole="button"
						disabled={ removing }
						onPress={ () =>
							navigation.push( 'Thread', { site, session, title: title || 'New chat' } )
						}
						style={ ( { pressed } ) => [
							styles.row,
							{ borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
						] }
					>
						<View style={ styles.grow }>
							<Label style={ styles.title } numberOfLines={ 1 }>
								{ title || 'New chat' }
							</Label>
							<Label>
								{ [
									sourceLabel( session.metadata?.platform ),
									relativeTime( session.last_activity_at ),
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
