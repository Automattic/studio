import { StateEffect, type Range } from '@codemirror/state';
import {
	Decoration,
	EditorView,
	ViewPlugin,
	WidgetType,
	type DecorationSet,
} from '@codemirror/view';
import type { SkillSlashCommand } from '@studio/agent/protocol/slash-commands';

export function skillMatches( text: string, skills: SkillSlashCommand[] ) {
	const matches = [];
	for ( const match of text.matchAll( /(?<!\S)\/([\w-]+)(?=\s)/g ) ) {
		const skill = skills.find( ( item ) => item.name === match[ 1 ] );
		if ( skill ) matches.push( { from: match.index, to: match.index + match[ 0 ].length, skill } );
	}
	return matches;
}

export type MountSkill = ( node: HTMLElement, skill?: SkillSlashCommand ) => void;

export const refreshSkills = StateEffect.define< null >();

class SkillWidget extends WidgetType {
	constructor(
		readonly skill: SkillSlashCommand,
		private mount: MountSkill
	) {
		super();
	}
	eq( other: SkillWidget ) {
		return (
			this.skill.name === other.skill.name &&
			this.skill.description === other.skill.description &&
			this.skill.displayName === other.skill.displayName
		);
	}
	toDOM() {
		const node = document.createElement( 'span' );
		this.mount( node, this.skill );
		return node;
	}
	destroy( node: HTMLElement ) {
		this.mount( node );
	}
}

export function skillDecorations( getSkills: () => SkillSlashCommand[], mount: MountSkill ) {
	function decorate( editor: EditorView, previous = Decoration.none ) {
		const text = editor.state.doc.toString();
		const skills = getSkills();
		const ranges: Range< Decoration >[] = [];
		const byStart = new Map(
			skillMatches( text, skills ).map( ( match ) => [ match.from, match ] )
		);
		// An accepted label stays atomic when its adjacent space is edited.
		for ( const cursor = previous.iter(); cursor.value; cursor.next() ) {
			if ( byStart.has( cursor.from ) ) continue;
			const widget = cursor.value.spec.widget as SkillWidget;
			const skill = skills.find( ( item ) => item.name === widget.skill.name );
			if ( skill && text.slice( cursor.from, cursor.to ) === '/' + skill.name ) {
				byStart.set( cursor.from, { from: cursor.from, to: cursor.to, skill } );
			}
		}
		for ( const { from, to, skill } of byStart.values() ) {
			ranges.push(
				Decoration.replace( { widget: new SkillWidget( skill, mount ) } ).range( from, to )
			);
		}
		return Decoration.set( ranges, true );
	}
	return ViewPlugin.define(
		( editor ) => ( {
			ranges: decorate( editor ),
			update( update ) {
				if (
					update.docChanged ||
					update.transactions.some( ( t ) => t.effects.some( ( e ) => e.is( refreshSkills ) ) )
				) {
					this.ranges = decorate( editor, this.ranges.map( update.changes ) );
				}
			},
		} ),
		{
			decorations: ( plugin ) => plugin.ranges,
			provide: ( plugin ) =>
				EditorView.atomicRanges.of(
					( editor ) => editor.plugin( plugin )?.ranges ?? Decoration.none
				),
		}
	);
}

export function endsWithSkill( ranges: DecorationSet | undefined, end: number ) {
	if ( ! ranges || ! end ) return false;
	const cursor = ranges.iter( end - 1 );
	return !! cursor.value && cursor.to === end;
}
