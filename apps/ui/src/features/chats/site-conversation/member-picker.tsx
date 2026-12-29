import { Checkbox, Input } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useState } from 'react';
import { memberKey } from '@/data/queries/use-site-members';
import { MemberName } from '../member-name';
import styles from './style.module.css';
import type { SiteMember } from '@studio/providers';

export function MemberPicker( {
	candidates,
	chosen,
	onChoose,
	disabled,
	peopleOnly = false,
}: {
	candidates: SiteMember[];
	chosen: string[];
	onChoose: ( member: SiteMember, checked: boolean ) => void;
	disabled: boolean;
	peopleOnly?: boolean;
} ) {
	const [ search, setSearch ] = useState( '' );
	const query = search.trim().toLocaleLowerCase();
	const shown = candidates.filter( ( { name } ) => name.toLocaleLowerCase().includes( query ) );
	const searchLabel = peopleOnly ? __( 'Search people' ) : __( 'Search people and bots' );
	return (
		<>
			<Input
				type="search"
				autoFocus
				aria-label={ searchLabel }
				placeholder={ searchLabel }
				value={ search }
				onChange={ ( event ) => setSearch( event.target.value ) }
			/>
			<div
				className={ styles.candidates }
				role="group"
				aria-label={ peopleOnly ? __( 'People' ) : __( 'People and bots' ) }
			>
				{ shown.map( ( member ) => (
					<label key={ memberKey( member ) }>
						<Checkbox
							checked={ chosen.includes( memberKey( member ) ) }
							disabled={ disabled }
							onCheckedChange={ ( checked ) => onChoose( member, checked ) }
						/>
						<span className={ styles.name }>
							<MemberName member={ member } />
						</span>
					</label>
				) ) }
				{ ! shown.length && (
					<p role="status" className={ styles.details }>
						{ __( 'Nobody matches your search.' ) }
					</p>
				) }
			</div>
		</>
	);
}
