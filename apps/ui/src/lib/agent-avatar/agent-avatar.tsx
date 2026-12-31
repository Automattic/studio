import { useState } from 'react';
import styles from './style.module.css';

/** A bot's or person's avatar, or their initial when it's missing or can't load. Their name is written next to it. */
export function AgentAvatar( { name, icon }: { name: string; icon?: string } ) {
	const [ failedIcon, setFailedIcon ] = useState< string >();
	return icon && icon !== failedIcon ? (
		<img className={ styles.avatar } src={ icon } alt="" onError={ () => setFailedIcon( icon ) } />
	) : (
		<span
			className={ styles.avatar }
			// Drawn in CSS, so it isn't selected or copied with the name.
			data-initial={ Array.from( name.trim() )[ 0 ]?.toLocaleUpperCase() }
			aria-hidden="true"
		/>
	);
}
