import { useTheme } from '@react-navigation/native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { SiteConversation } from '@studio/providers/types';
import { radius, space, type } from './theme';
import { Action, Field, Label } from './ui';

type SiteQuestion = NonNullable< SiteConversation[ 'messages' ][ number ][ 'question' ] >;

/** What a bot asked. Tapping a choice answers; with several, or in one's own words, Send does. */
export function Question( {
	question,
	disabled,
	onAnswer,
}: {
	question: SiteQuestion;
	disabled: boolean;
	onAnswer: ( text: string ) => void;
} ) {
	const { colors } = useTheme();
	const [ picked, setPicked ] = useState< string[] >( [] );
	const [ text, setText ] = useState( '' );
	const open = question.state === 'open';
	// Picking files isn't here yet, so a question that takes only files is answered in Studio.
	const typed = question.allow_text;
	const answer = [ ...picked, text.trim() ].filter( Boolean ).join( ', ' );
	return (
		<View style={ local.question }>
			<Label>{ question.text }</Label>
			{ open &&
				question.choices.map( ( { label, description } ) => {
					const selected = picked.includes( label );
					return (
						<Pressable
							key={ label }
							accessibilityRole={ question.multiple ? 'checkbox' : 'button' }
							accessibilityState={ { checked: question.multiple ? selected : undefined, disabled } }
							disabled={ disabled }
							onPress={ () => {
								if ( ! question.multiple ) return onAnswer( label );
								setPicked( ( labels ) =>
									selected ? labels.filter( ( item ) => item !== label ) : [ ...labels, label ]
								);
							} }
							style={ [ local.choice, { borderColor: selected ? colors.primary : colors.border } ] }
						>
							<Label style={ { fontWeight: '600' } }>{ label }</Label>
							{ !! description && (
								<Label style={ { fontSize: type.small } }>{ description }</Label>
							) }
						</Pressable>
					);
				} ) }
			{ open && typed && (
				<Field
					accessibilityLabel="Your answer"
					placeholder={ question.choices.length ? 'Or type an answer…' : 'Type an answer…' }
					value={ text }
					onChangeText={ setText }
					multiline
				/>
			) }
			{ open && ( typed || question.multiple ) && (
				<Action
					title="Answer"
					disabled={ disabled || ! answer }
					onPress={ () => onAnswer( answer ) }
				/>
			) }
			{ open && question.max_files > 0 && (
				<Label style={ { fontSize: type.small } }>Send files from Studio on your computer.</Label>
			) }
			{ ! open && (
				<Label style={ { fontSize: type.small } }>
					{ question.state === 'answered' ? 'Answered' : 'No longer waiting for an answer' }
				</Label>
			) }
		</View>
	);
}

const local = StyleSheet.create( {
	question: { gap: space.sm, paddingVertical: space.sm },
	choice: { borderWidth: 1, borderRadius: radius.control, padding: space.md, minHeight: 44 },
} );
