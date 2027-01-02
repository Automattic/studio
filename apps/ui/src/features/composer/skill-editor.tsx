import {
	cursorCharLeft,
	cursorCharRight,
	deleteCharBackward,
	deleteCharForward,
	history,
	historyKeymap,
	isolateHistory,
} from '@codemirror/commands';
import { Annotation, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { Popover } from '@studio/ds';
import { useScrollFade } from '@studio/ds/hooks';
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
import { createPortal } from 'react-dom';
import builtInDescriptions from 'virtual:composer-skill-descriptions';
import { getSkillIcon } from './composer-commands';
import styles from './style.module.css';
import type { SkillSlashCommand } from '@studio/agent/protocol/slash-commands';
import {
	endsWithSkill,
	refreshSkills,
	skillDecorations,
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
	draftBeforeSearch?: string;
	skills: SkillSlashCommand[];
	onChange: ( value: string, endsInSkill?: boolean ) => void;
	onPaste?: ClipboardEventHandler;
	onKeyDown: KeyboardEventHandler;
	placeholder: string;
	aria: AriaAttributes;
}

const restoringDraft = Annotation.define< boolean >();

function replaceEditorText(
	editor: EditorView,
	value: string,
	annotations: Annotation< unknown >[]
) {
	const text = editor.state.doc.toString();
	// CodeMirror counts CRLF as one character; diff and select in document offsets.
	value = editor.state.toText( value ).toString();
	let start = 0;
	while ( start < text.length && start < value.length && text[ start ] === value[ start ] ) {
		start++;
	}
	let oldEnd = text.length;
	let newEnd = value.length;
	while ( oldEnd > start && newEnd > start && text[ oldEnd - 1 ] === value[ newEnd - 1 ] ) {
		oldEnd--;
		newEnd--;
	}
	editor.dispatch( {
		changes: { from: start, to: oldEnd, insert: value.slice( start, newEnd ) },
		selection: { anchor: value.length },
		annotations,
	} );
}

export function SkillEditor( { ref, ...props }: Props ) {
	const host = useRef< HTMLDivElement >( null );
	const setScrollElement = useScrollFade< HTMLElement >();
	const view = useRef< EditorView | null >( null );
	const latest = useRef( props );
	const draftBeforeSearch = useRef( props.draftBeforeSearch );
	const [ widgets, setWidgets ] = useState( () => new Map< HTMLElement, SkillSlashCommand >() );

	function setSelectionRange( start: number, end: number ) {
		const editor = view.current;
		if ( ! editor ) return;
		const length = editor.state.doc.length;
		editor.dispatch( {
			selection: { anchor: Math.min( start, length ), head: Math.min( end, length ) },
		} );
	}
	useImperativeHandle(
		ref,
		() => ( {
			get element() {
				return view.current?.contentDOM ?? null;
			},
			get selectionStart() {
				return view.current?.state.selection.main.from ?? 0;
			},
			get selectionEnd() {
				return view.current?.state.selection.main.to ?? 0;
			},
			focus() {
				view.current?.focus();
			},
			focusAtEnd() {
				this.focus();
				const end = view.current?.state.doc.length ?? 0;
				setSelectionRange( end, end );
			},
			setSelectionRange,
		} ),
		[]
	);

	useLayoutEffect( () => {
		latest.current = props;
	} );

	useLayoutEffect( () => {
		if ( ! host.current ) return;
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
			doc: latest.current.value,
			extensions: [
				tokens,
				EditorView.lineWrapping,
				EditorView.contentAttributes.of( { 'data-slot': 'input-group-control' } ),
				history(),
				EditorState.transactionExtender.of( ( transaction ) =>
					transaction.docChanged && latest.current.draftBeforeSearch !== undefined
						? { annotations: Transaction.addToHistory.of( false ) }
						: null
				),
				keymap.of( [
					...historyKeymap,
					{ key: 'ArrowLeft', run: cursorCharLeft },
					{ key: 'ArrowRight', run: cursorCharRight },
					{ key: 'Backspace', run: deleteCharBackward },
					{ key: 'Delete', run: deleteCharForward },
				] ),
				EditorView.updateListener.of( ( update ) => {
					if (
						update.docChanged &&
						! update.transactions.some( ( transaction ) =>
							transaction.annotation( restoringDraft )
						) &&
						update.state.doc.toString() !== latest.current.value
					)
						latest.current.onChange(
							update.state.doc.toString(),
							endsWithSkill( update.view.plugin( tokens )?.ranges, update.state.doc.length )
						);
				} ),
			],
		} );
		view.current = editor;
		setScrollElement( editor.scrollDOM );
		return () => {
			view.current = null;
			setScrollElement( null );
			editor.destroy();
		};
	}, [ setScrollElement ] );

	const catalog = JSON.stringify( props.skills );
	useLayoutEffect( () => {
		const editor = view.current;
		if ( ! editor ) return;
		// Site and global skills can arrive after a draft has been restored.
		editor.dispatch( { effects: refreshSkills.of( null ) } );
	}, [ catalog ] );

	useLayoutEffect( () => {
		const editor = view.current;
		if ( ! editor ) return;
		const previousDraft = draftBeforeSearch.current;
		draftBeforeSearch.current = props.draftBeforeSearch;
		if (
			previousDraft !== undefined &&
			props.draftBeforeSearch === undefined &&
			previousDraft !== editor.state.doc.toString()
		) {
			// Remove the temporary fragment before recording a selected skill or a regular edit.
			replaceEditorText( editor, previousDraft, [
				restoringDraft.of( true ),
				Transaction.addToHistory.of( false ),
			] );
		}
		const text = editor.state.doc.toString();
		if ( text !== props.value ) {
			replaceEditorText( editor, props.value, [
				Transaction.addToHistory.of( props.draftBeforeSearch === undefined && !! props.value ),
				isolateHistory.of( 'full' ),
			] );
		}
	}, [ props.draftBeforeSearch, props.value ] );

	useLayoutEffect( () => {
		const editor = view.current;
		if ( ! editor ) return;
		const content = editor.contentDOM;
		content.setAttribute( 'role', 'combobox' );
		content.setAttribute( 'aria-multiline', 'true' );
		content.setAttribute( 'aria-placeholder', props.placeholder );
		content.setAttribute( 'spellcheck', 'true' );
		for ( const [ key, value ] of Object.entries( props.aria ) ) {
			if ( value === undefined ) content.removeAttribute( key );
			else content.setAttribute( key, String( value ) );
		}
	} );
	return (
		<>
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
			{ Array.from( widgets, ( [ node, skill ] ) =>
				createPortal( <SkillLabel skill={ skill } Icon={ getSkillIcon( skill.name ) } />, node )
			) }
		</>
	);
}
