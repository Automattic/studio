import { useTheme } from '@react-navigation/native';
import {
	Image,
	StyleSheet,
	Text,
	TextInput,
	View,
	type TextInputProps,
	type TextProps,
} from 'react-native';

export const styles = StyleSheet.create( {
	page: { flex: 1 },
	padded: { padding: 16, gap: 12 },
	row: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 12,
		padding: 16,
		borderBottomWidth: StyleSheet.hairlineWidth,
	},
	grow: { flex: 1 },
	title: { fontSize: 18, fontWeight: '600' },
	icon: { width: 48, height: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
	field: { borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 16 },
} );

export function Label( { style, ...props }: TextProps ) {
	const { colors } = useTheme();
	return <Text { ...props } style={ [ { color: colors.text, fontSize: 16 }, style ] } />;
}

export function Issue( { text }: { text: string } ) {
	return (
		<Label accessibilityRole="alert" accessibilityLiveRegion="polite">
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
