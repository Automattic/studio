import { CircleHelpIcon, EarthIcon, LockIcon, UserIcon } from '@studio/ds/icons';
import type { SiteVisibility } from '@studio/providers';

export type AccessValue = SiteVisibility | 'link';

const accessIcons = {
	link: LockIcon,
	private: LockIcon,
	'coming-soon': UserIcon,
	public: EarthIcon,
} satisfies Record< AccessValue, typeof LockIcon >;

export function VisibilityIcon( { value }: { value?: AccessValue } ) {
	const Icon = value ? accessIcons[ value ] : CircleHelpIcon;
	return <Icon />;
}
