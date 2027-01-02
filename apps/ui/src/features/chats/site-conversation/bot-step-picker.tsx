import { DEFAULT_BOT_STEP_MODE } from '@studio/common/lib/user-settings/preferences';
import { IconButton, Menu } from '@studio/ds';
import { ListTree } from 'lucide-react';
import { botStepLabel, botStepOptions } from '@/data/bot-step-preference';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import type { BotStepMode } from '@studio/common/lib/user-settings/preferences';

export function BotStepPicker() {
	const { data } = useUserPreferences();
	const save = useSaveUserPreferences();
	return (
		<Menu.Root>
			<Menu.Trigger render={ <IconButton icon={ <ListTree /> } label={ botStepLabel() } /> } />
			<Menu.Popup align="end">
				<Menu.RadioGroup
					aria-label={ botStepLabel() }
					value={ data?.botStepMode ?? DEFAULT_BOT_STEP_MODE }
					onValueChange={ ( botStepMode: BotStepMode ) => save.mutate( { botStepMode } ) }
				>
					{ botStepOptions().map( ( { value, label } ) => (
						<Menu.RadioItem key={ value } value={ value }>
							{ label }
						</Menu.RadioItem>
					) ) }
				</Menu.RadioGroup>
			</Menu.Popup>
		</Menu.Root>
	);
}
