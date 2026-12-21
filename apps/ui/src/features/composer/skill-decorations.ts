import { agentMentionPattern } from '@/lib/agent-mention';
import { chatMentionPattern } from '@/lib/chat-mention';
import { __ } from '@wordpress/i18n';
import { StateEffect, type Range } from '@codemirror/state';
import {
	Decoration,
	EditorView,
	ViewPlugin,
	WidgetType,
	type DecorationSet,
} from '@codemirror/view';
import type { SkillSlashCommand } from '@studio/agent/protocol/slash-commands';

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
		const chats = Array.from( text.matchAll( chatMentionPattern ) );
		const agents = Array.from( text.matchAll( agentMentionPattern ) );
		const mentions = [ ...chats, ...agents ];
		const ranges: Range< Decoration >[] = [];
		for ( const match of text.matchAll( /(?<!\S)\/([\w-]+)(?=\s|$)/g ) ) {
			const from = match.index;
			if ( mentions.some( ( m ) => from >= m.index && from < m.index + m[ 0 ].length ) ) continue;
			const to = from + match[ 0 ].length;
			// At the end of the draft, keep an accepted label while the user edits its trailing space.
			if ( to === text.length ) {
				const prior = previous.iter( from );
				if ( ! prior.value || prior.from !== from || prior.to !== to ) continue;
			}
			const skill = skills.find( ( item ) => item.name === match[ 1 ] );
			if ( ! skill ) continue;
			ranges.push(
				Decoration.replace( { widget: new SkillWidget( skill, mount ) } ).range( from, to )
			);
		}
		for ( const match of mentions ) {
			const agent = agents.includes( match );
			const chat = {
				name: ( agent ? 'agent:' : 'chat:' ) + match[ 2 ],
				displayName: agent ? '@' + match[ 1 ] : match[ 1 ],
				description: agent ? __( 'Mentioned agent' ) : __( 'Referenced chat' ),
			};
			ranges.push(
				Decoration.replace( { widget: new SkillWidget( chat, mount ) } ).range(
					match.index,
					match.index + match[ 0 ].length
				)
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
