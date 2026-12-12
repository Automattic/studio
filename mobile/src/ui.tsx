import { useTheme } from '@react-navigation/native';
import {
	Image,
	Pressable,
	StyleSheet,
	Text,
	TextInput,
	View,
	type TextInputProps,
	type TextProps,
} from 'react-native';
import { accent, onAccent, radius, space, type } from './theme';

export const styles = StyleSheet.create( {
	page: { flex: 1 },
	padded: { padding: space.lg, gap: space.md },
	row: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: space.md,
		padding: space.lg,
		borderBottomWidth: StyleSheet.hairlineWidth,
	},
	grow: { flex: 1 },
	title: { fontSize: type.title, fontWeight: '600' },
	heading: { fontSize: type.heading, fontWeight: '600' },
	icon: {
		width: 44,
		height: 44,
		borderRadius: radius.control,
		alignItems: 'center',
		justifyContent: 'center',
	},
	field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: type.body },
	composer: { gap: space.sm, padding: space.sm, borderWidth: 1, borderRadius: radius.composer },
	composerInput: { borderWidth: 0, maxHeight: 140 },
} );

export function Label( { style, ...props }: TextProps ) {
	const { colors } = useTheme();
	return <Text { ...props } style={ [ { color: colors.text, fontSize: type.body }, style ] } />;
}

export function Issue( { text }: { text: string } ) {
	const { colors } = useTheme();
	return (
		<Label
			style={ { color: colors.notification } }
			accessibilityRole="alert"
			accessibilityLiveRegion="polite"
		>
			{ text }
		</Label>
	);
}

export function Field( { style, ...props }: TextInputProps ) {
	const { colors } = useTheme();
	return (
		<TextInput
			{ ...props }
			placeholderTextColor={ colors.text }
			selectionColor={ colors.primary }
			style={ [
				styles.field,
				{ color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
				style,
			] }
		/>
	);
}

export function Action( {
	title,
	onPress,
	disabled,
	secondary,
}: {
	title: string;
	onPress: () => void;
	disabled?: boolean;
	secondary?: boolean;
} ) {
	const { colors } = useTheme();
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={ { disabled } }
			disabled={ disabled }
			onPress={ onPress }
			style={ ( { pressed } ) => ( {
				alignItems: 'center',
				justifyContent: 'center',
				minHeight: 44,
				paddingHorizontal: space.md,
				borderRadius: radius.control,
				backgroundColor: secondary ? colors.card : accent,
				opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
			} ) }
		>
			<Label style={ { color: secondary ? colors.primary : onAccent, fontWeight: '600' } }>
				{ title }
			</Label>
		</Pressable>
	);
}

export function AgentIcon( { name, uri }: { name: string; uri?: string } ) {
	const { colors } = useTheme();
	return (
		<View style={ [ styles.icon, { backgroundColor: colors.border } ] }>
			<Label style={ styles.title }>{ name.slice( 0, 1 ).toUpperCase() }</Label>
			{ uri && <Image source={ { uri } } style={ [ StyleSheet.absoluteFill, styles.icon ] } /> }
		</View>
	);
}

export const sourceLabel = ( platform?: string | null ) =>
	platform ? platform[ 0 ].toUpperCase() + platform.slice( 1 ) : 'App';
export const host = ( origin: string ) => new URL( origin ).host;
export const errorText = ( error: unknown ) =>
	error instanceof Error ? error.message : 'Something went wrong.';
