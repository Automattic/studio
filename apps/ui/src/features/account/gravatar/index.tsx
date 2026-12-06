import { AvatarIcon } from '@studio/ds/icons';
import { useEffect, useState } from 'react';
import styles from './style.module.css';

async function sha256Hex( input: string ): Promise< string > {
	const digest = await crypto.subtle.digest( 'SHA-256', new TextEncoder().encode( input ) );
	return Array.from( new Uint8Array( digest ) )
		.map( ( b ) => b.toString( 16 ).padStart( 2, '0' ) )
		.join( '' );
}

function useGravatarUrl( email: string | undefined ): string | undefined {
	const [ url, setUrl ] = useState< string | undefined >( undefined );

	useEffect( () => {
		if ( ! email ) {
			setUrl( undefined );
			return;
		}
		let cancelled = false;
		void sha256Hex( email.trim().toLowerCase() ).then( ( hash ) => {
			if ( cancelled ) {
				return;
			}
			setUrl( `https://www.gravatar.com/avatar/${ hash }?s=64&d=404` );
		} );
		return () => {
			cancelled = true;
		};
	}, [ email ] );

	return url;
}

type GravatarProps = {
	email: string;
	className?: string;
};

export function Gravatar( { email, className }: GravatarProps ) {
	const url = useGravatarUrl( email );
	const [ erroredUrl, setErroredUrl ] = useState< string >();

	return (
		<span aria-hidden="true" className={ `${ styles.root } ${ className ?? '' }` }>
			<AvatarIcon className={ styles.fallback } />
			{ url && url !== erroredUrl ? (
				<img className={ styles.image } src={ url } alt="" onError={ () => setErroredUrl( url ) } />
			) : null }
		</span>
	);
}
