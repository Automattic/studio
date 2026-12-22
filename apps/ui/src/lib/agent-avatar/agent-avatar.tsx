import styles from './style.module.css';

/** A bot's avatar, or its initial when it has none. Its name is written next to it. */
export function AgentAvatar( { name, icon }: { name: string; icon?: string } ) {
	return icon ? (
		<img className={ styles.avatar } src={ icon } alt="" />
	) : (
		<span className={ styles.avatar } aria-hidden="true">
			{ Array.from( name.trim() )[ 0 ]?.toLocaleUpperCase() }
		</span>
	);
}
