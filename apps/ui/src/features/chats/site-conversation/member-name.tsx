import { Badge } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { AgentAvatar } from '@/lib/agent-avatar';
import type { SiteMember } from '@studio/providers';

export function MemberName( {
	member,
}: {
	member: Pick< SiteMember, 'type' | 'name' | 'avatar' >;
} ) {
	return (
		<>
			<AgentAvatar name={ member.name } icon={ member.avatar } />
			{ member.name }
			{ member.type === 'bot' && <Badge size="xs">{ __( 'Bot' ) }</Badge> }
		</>
	);
}
