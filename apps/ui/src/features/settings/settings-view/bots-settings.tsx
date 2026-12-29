import { Tabs, TabsList, TabsScopeIndicator, TabsTrigger } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { AutomationsPanel } from './automations-panel';
import { BotsPanel } from './bots-panel';
import { InstructionsSettings } from './instructions-settings';
import { SkillsPanel } from './skills-panel';
import styles from './style.module.css';
import type { SkillDraft } from '@/data/core';

type BotsTab = 'bots' | 'automations' | 'skills' | 'instructions';

/** The user's bots, what they do by themselves, and what they share: the skills to pick from, and instructions for all. */
export function BotsSettings( {
	tab,
	onTabChange,
	hasSite,
	onCreateSkillInChat,
}: {
	tab: BotsTab;
	onTabChange: ( tab: BotsTab | 'site-skills' | 'site-instructions' ) => void;
	hasSite: boolean;
	onCreateSkillInChat?: ( draft: SkillDraft ) => void;
} ) {
	return (
		<div className={ styles.botsSettings }>
			<Tabs value={ tab } onValueChange={ ( next: BotsTab ) => onTabChange( next ) }>
				<TabsList variant="scope" aria-label={ __( 'Bots' ) }>
					<TabsTrigger value="bots">{ __( 'Bots' ) }</TabsTrigger>
					<TabsTrigger value="automations">{ __( 'Automations' ) }</TabsTrigger>
					<TabsTrigger value="skills">{ __( 'Skills' ) }</TabsTrigger>
					<TabsTrigger value="instructions">{ __( 'Instructions' ) }</TabsTrigger>
					<TabsScopeIndicator />
				</TabsList>
			</Tabs>
			{ tab === 'bots' && <BotsPanel /> }
			{ tab === 'automations' && <AutomationsPanel /> }
			{ tab === 'skills' && (
				<SkillsPanel
					forBots
					onManageSite={ hasSite ? () => onTabChange( 'site-skills' ) : undefined }
					onCreateInChat={ onCreateSkillInChat }
				/>
			) }
			{ tab === 'instructions' && (
				<InstructionsSettings
					forBots
					onManageSite={ hasSite ? () => onTabChange( 'site-instructions' ) : undefined }
				/>
			) }
		</div>
	);
}
