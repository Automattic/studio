import { clsx } from 'clsx';
import { createContext, useContext, useId, type ComponentProps, type ReactNode } from 'react';
import { ShortcutButton } from '../button';
import styles from './style.module.css';

const QuestionnaireContext = createContext( { name: '', multiple: false } );

const ARROW_STEPS: Record< string, number > = {
	ArrowDown: 1,
	ArrowRight: 1,
	ArrowUp: -1,
	ArrowLeft: -1,
};

/**
 * One question as a fieldset, answered with native radios, or checkboxes when
 * `multiple`. Arrow keys move between the choices without picking one. With
 * `shortcuts`, a key pressed inside the question picks its matching choice.
 */
export function Questionnaire( {
	multiple = false,
	shortcuts = false,
	variant,
	className,
	onKeyDown,
	...props
}: ComponentProps< 'fieldset' > & {
	multiple?: boolean;
	shortcuts?: boolean;
	variant?: 'message';
} ) {
	const name = useId();
	return (
		<QuestionnaireContext.Provider value={ { name, multiple } }>
			<fieldset
				data-slot="questionnaire"
				data-variant={ variant }
				className={ clsx( styles.questionnaire, className ) }
				onKeyDown={ ( event ) => {
					onKeyDown?.( event );
					const root = event.currentTarget;
					// Portalled popups, like an image viewer, bubble here through React.
					if (
						root.disabled ||
						event.target instanceof HTMLTextAreaElement ||
						event.defaultPrevented ||
						! root.contains( event.target as Node )
					) {
						return;
					}
					const inputs = [ ...root.querySelectorAll( 'input' ) ].filter(
						( input ) => input.name === name && ! input.disabled
					);
					const index = inputs.indexOf( event.target as HTMLInputElement );
					const step = ARROW_STEPS[ event.key ];
					if ( index >= 0 && step ) {
						event.preventDefault();
						inputs[ ( index + step + inputs.length ) % inputs.length ].focus();
						return;
					}
					if (
						! shortcuts ||
						event.repeat ||
						event.metaKey ||
						event.ctrlKey ||
						event.altKey ||
						! /^[a-z0-9]$/i.test( event.key )
					) {
						return;
					}
					const key = event.key.toUpperCase();
					const input = inputs.find(
						( candidate ) =>
							candidate.getAttribute( 'aria-keyshortcuts' )?.split( ' ' ).includes( key )
					);
					if ( input ) {
						event.preventDefault();
						input.click();
						return;
					}
					const field = root.querySelector< HTMLTextAreaElement >(
						`textarea[aria-keyshortcuts~="${ key }"]:enabled`
					);
					if ( field ) {
						event.preventDefault();
						field.focus();
					}
				} }
				{ ...props }
			/>
		</QuestionnaireContext.Provider>
	);
}

/** The question. A legend, so it names the fieldset. */
export function QuestionnaireTitle( { className, ...props }: ComponentProps< 'legend' > ) {
	return <legend className={ clsx( styles.title, className ) } { ...props } />;
}

export function QuestionnaireDescription( { className, ...props }: ComponentProps< 'span' > ) {
	return <span className={ clsx( styles.description, className ) } { ...props } />;
}

export function QuestionnaireChoices( {
	layout = 'list',
	className,
	...props
}: ComponentProps< 'div' > & { layout?: 'list' | 'grid' } ) {
	return (
		<div
			data-layout={ layout === 'list' ? undefined : layout }
			className={ clsx( styles.choices, className ) }
			{ ...props }
		/>
	);
}

export function QuestionnaireChoice( {
	variant,
	label,
	description,
	shortcut,
	shortcutPosition,
	checked,
	disabled,
	wide = false,
	media,
	action,
	className,
	onSelect,
}: {
	label: string;
	variant?: ComponentProps< typeof ShortcutButton >[ 'variant' ];
	description?: ReactNode;
	/** A key or list of keys that pick this choice. The first is shown. */
	shortcut?: string | string[];
	shortcutPosition?: 'start' | 'end';
	checked: boolean;
	disabled?: boolean;
	/** Spans every column of a grid. */
	wide?: boolean;
	/** An image above the label. */
	media?: ReactNode;
	/** A control beside the choice rather than inside its label, like a zoom button. */
	action?: ReactNode;
	className?: string;
	onSelect: () => void;
} ) {
	const { name, multiple } = useContext( QuestionnaireContext );
	const id = useId();
	const keys = typeof shortcut === 'string' ? [ shortcut ] : shortcut;
	return (
		<div
			data-slot="questionnaire-choice"
			data-checked={ checked || undefined }
			data-wide={ wide || undefined }
			className={ clsx( styles.item, className ) }
		>
			<ShortcutButton
				variant={ variant }
				selected={ checked }
				media={ media }
				shortcut={ keys?.[ 0 ] }
				shortcutPosition={ shortcutPosition }
				input={
					<input
						type={ multiple ? 'checkbox' : 'radio' }
						name={ name }
						checked={ checked }
						disabled={ disabled }
						aria-labelledby={ `${ id }-label` }
						aria-describedby={ description ? `${ id }-description` : undefined }
						aria-keyshortcuts={ disabled ? undefined : keys?.join( ' ' ) }
						onChange={ onSelect }
						// A checked radio fires no change event, yet picking it again still answers.
						onClick={ ! multiple && checked ? onSelect : undefined }
					/>
				}
			>
				<span className={ styles.label }>
					<span id={ `${ id }-label` }>{ label }</span>
					{ description ? (
						<span id={ `${ id }-description` } className={ styles.description }>
							{ description }
						</span>
					) : null }
				</span>
			</ShortcutButton>
			{ action }
		</div>
	);
}

/** A response written in the user's own words. */
export function QuestionnaireAnswer( { className, ...props }: ComponentProps< 'span' > ) {
	return (
		<span
			data-slot="questionnaire-answer"
			className={ clsx( styles.answer, className ) }
			{ ...props }
		/>
	);
}
