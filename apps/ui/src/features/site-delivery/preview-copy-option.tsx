import { Checkbox, Field, FieldContent, FieldDescription, FieldLabel } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useId } from 'react';
import styles from './style.module.css';

export const getPreviewCopyLabel = () => __( 'Let visitors copy this site' );

export function PreviewCopyOption( {
	checked,
	disabled,
	onCheckedChange,
}: {
	checked: boolean;
	disabled: boolean;
	onCheckedChange: ( checked: boolean ) => void;
} ) {
	const id = useId();
	return (
		<Field orientation="horizontal" className={ styles.previewCopyOption }>
			<Checkbox
				id={ id }
				aria-describedby={ `${ id }-description` }
				checked={ checked }
				disabled={ disabled }
				onCheckedChange={ onCheckedChange }
			/>
			<FieldContent>
				<FieldLabel htmlFor={ id }>{ getPreviewCopyLabel() }</FieldLabel>
				<FieldDescription id={ `${ id }-description` }>
					{ __(
						'Anyone with the link can download the whole site: content, plugins, settings, users and their emails.'
					) }
				</FieldDescription>
			</FieldContent>
		</Field>
	);
}
