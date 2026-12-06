import { getProvider, type ProviderId } from '@studio/providers';
import styles from './style.module.css';
export function ModelRowDescription( { provider, note }: { provider: ProviderId; note?: string } ) {
	return (
		<span className={ styles.description }>
			<span>{ getProvider( provider ).label }</span>
			{ note && <span>{ note }</span> }
		</span>
	);
}
