import {
	cursorCharLeft,
	cursorCharRight,
	deleteCharBackward,
	deleteCharForward,
	history,
	historyKeymap,
} from '@codemirror/commands';
import { Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { InputGroupTextarea, Popover } from '@studio/ds';
import {
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
	type AriaAttributes,
	type ClipboardEventHandler,
	type KeyboardEventHandler,
	type Ref,
} from 'react';
import { clsx } from 'clsx';
import { createPortal } from 'react-dom';
import builtInDescriptions from 'virtual:composer-skill-descriptions';
import { getSkillIcon } from './composer-commands';
import styles from './style.module.css';
import type { SkillSlashCommand } from '@studio/agent/protocol/slash-commands';
import {
	endsWithSkill,
	refreshSkills,
	skillDecorations,
	skillMatches,
	type MountSkill,
} from './skill-decorations';

export interface ComposerEditorHandle {
	readonly element: HTMLElement | null;
	readonly selectionStart: number;
	readonly selectionEnd: number;
	focus(): void;
	focusAtEnd(): void;
	setSelectionRange( start: number, end: number ): void;
}

function SkillLabel( {
	skill,
	Icon,
}: {
	skill: SkillSlashCommand;
	Icon: ReturnType< typeof getSkillIcon >;
} ) {
	const descriptionId = useId();
	return (
		<Popover.Root>
			<Popover.Trigger className={ styles.skillLabel }>
				<Icon />
				{ skill.displayName ?? skill.name }
			</Popover.Trigger>
			<Popover.Popup
				aria-describedby={ descriptionId }
				side="top"
				align="start"
				sideOffset={ 8 }
				className={ styles.skillDetails }
			>
				<Popover.Title>{ skill.displayName ?? skill.name }</Popover.Title>
				<Popover.Description id={ descriptionId }>
					{ builtInDescriptions.get( skill.name ) ?? skill.description }
				</Popover.Description>
			</Popover.Popup>
		</Popover.Root>
	);
}

interface Props {
	ref: Ref< ComposerEditorHandle >;
	value: string;
	skills: SkillSlashCommand[];
	onChange: ( value: string, endsInSkill?: boolean ) => void;
	onPaste: ClipboardEventHandler;
	onKeyDown: KeyboardEventHandler;
	placeholder: string;
	shimmer: boolean;
	aria: AriaAttributes;
}

// Plain drafts use the native textarea. Once a skill is recognized, the editor
// decorates its source range, so clipboard, history and submission still use /name.
export function SkillEditor( { ref, ...props }: Props ) {
	const native = useRef< HTMLTextAreaElement >( null );
	const host = useRef< HTMLDivElement >( null );
	const view = useRef< EditorView | null >( null );
	const previous = useRef( props.value );
	const latest = useRef( props );
	const [ rich, setRich ] = useState( false );
	const [ composing, setComposing ] = useState( false );
	const [ widgets, setWidgets ] = useState( () => new Map< HTMLElement, SkillSlashCommand >() );
	const seed = useRef( { text: props.value, start: 0, end: 0, focus: false } );

	function setSelectionRange( start: number, end: number ) {
		if ( view.current ) view.current.dispatch( { selection: { anchor: start, head: end } } );
		else {
			native.current?.setSelectionRange( start, end );
			seed.current.start = start;
			seed.current.end = end;
		}
	}
	useImperativeHandle(
		ref,
		() => ( {
			get element() {
				return view.current?.contentDOM ?? native.current;
			},
			get selectionStart() {
				return view.current?.state.selection.main.from ?? native.current?.selectionStart ?? 0;
			},
			get selectionEnd() {
				return view.current?.state.selection.main.to ?? native.current?.selectionEnd ?? 0;
			},
			focus() {
				if ( view.current ) view.current.focus();
				else {
					native.current?.focus();
					seed.current.focus = true;
				}
			},
			focusAtEnd() {
				this.focus();
				const end = view.current?.state.doc.length ?? native.current?.value.length ?? 0;
				setSelectionRange( end, end );
			},
			setSelectionRange,
		} ),
		[]
	);

	useLayoutEffect( () => {
		latest.current = props;
		const node = native.current;
		if ( node && ! composing && ! rich && skillMatches( props.value, props.skills ).length ) {
			seed.current = {
				text: previous.current,
				start: node.selectionStart,
				end: node.selectionEnd,
				focus: node === document.activeElement,
			};
			setRich( true );
		}
		previous.current = props.value;
	}, [ props, composing, rich ] );

	useLayoutEffect( () => {
		if ( ! rich || ! host.current ) return;
		const mount: MountSkill = ( node, skill ) =>
			setWidgets( ( current ) => {
				const next = new Map( current );
				if ( skill ) next.set( node, skill );
				else next.delete( node );
				return next;
			} );
		const tokens = skillDecorations( () => latest.current.skills, mount );
		const editor = new EditorView( {
			parent: host.current,
			doc: seed.current.text,
			extensions: [
				tokens,
				EditorView.lineWrapping,
				history(),
				keymap.of( [
					...historyKeymap,
					{ key: 'ArrowLeft', run: cursorCharLeft },
					{ key: 'ArrowRight', run: cursorCharRight },
					{ key: 'Backspace', run: deleteCharBackward },
					{ key: 'Delete', run: deleteCharForward },
				] ),
				EditorView.updateListener.of( ( update ) => {
					if ( update.docChanged && update.state.doc.toString() !== latest.current.value )
						latest.current.onChange(
							update.state.doc.toString(),
							endsWithSkill( update.view.plugin( tokens )?.ranges, update.state.doc.length )
						);
				} ),
			],
		} );
		view.current = editor;
		if ( seed.current.focus ) editor.focus();
		return () => {
			view.current = null;
			editor.destroy();
		};
	}, [ rich ] );

	const catalog = JSON.stringify( props.skills );
	useLayoutEffect( () => {
		const editor = view.current;
		if ( ! editor ) return;
		// Site and global skills can arrive after a draft has been restored.
		editor.dispatch( { effects: refreshSkills.of( null ) } );
	}, [ catalog, rich ] );

	useLayoutEffect( () => {
		const editor = view.current;
		if ( ! editor ) return;
		const text = editor.state.doc.toString();
		if ( text !== props.value ) {
			editor.dispatch( {
				changes: { from: 0, to: text.length, insert: props.value },
				selection: { anchor: props.value.length },
				annotations: Transaction.addToHistory.of( !! props.value ),
			} );
		}
	}, [ props.value, rich ] );

	useLayoutEffect( () => {
		const editor = view.current;
		if ( ! editor ) return;
		const content = editor.contentDOM;
		content.setAttribute( 'role', 'combobox' );
		content.setAttribute( 'aria-multiline', 'true' );
		content.setAttribute( 'spellcheck', 'true' );
		for ( const [ key, value ] of Object.entries( props.aria ) ) {
			if ( value === undefined ) content.removeAttribute( key );
			else content.setAttribute( key, String( value ) );
		}
	} );
	useLayoutEffect( () => {
		if ( rich ) setSelectionRange( seed.current.start, seed.current.end );
	}, [ rich ] );

	return (
		<>
			{ rich ? (
				<div
					ref={ host }
					className={ styles.skillEditor }
					onPasteCapture={ props.onPaste }
					onKeyDownCapture={ ( event ) => {
						if ( event.target !== view.current?.contentDOM ) return;
						props.onKeyDown( event );
						if ( event.defaultPrevented ) event.stopPropagation();
					} }
				/>
			) : (
				<InputGroupTextarea
					ref={ native }
					className={ clsx( styles.input, props.shimmer && styles.inputShimmering ) }
					rows={ 1 }
					placeholder={ props.placeholder }
					role="combobox"
					{ ...props.aria }
					value={ props.value }
					onChange={ ( event ) => props.onChange( event.target.value ) }
					onCompositionStart={ () => setComposing( true ) }
					onCompositionEnd={ () => setComposing( false ) }
					onKeyDown={ props.onKeyDown }
					onPaste={ props.onPaste }
				/>
			) }
			{ rich && ! props.value && ! props.shimmer && (
				<span aria-hidden="true" className={ styles.placeholder }>
					{ props.placeholder }
				</span>
			) }
			{ Array.from( widgets, ( [ node, skill ] ) =>
				createPortal( <SkillLabel skill={ skill } Icon={ getSkillIcon( skill.name ) } />, node )
			) }
		</>
	);
}
