import { DarkTheme, DefaultTheme, type Theme } from '@react-navigation/native';

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const type = { small: 13, body: 16, title: 18, heading: 24 };
export const radius = { control: 10, composer: 18 };
export const accent = '#3858e9';
export const onAccent = '#fff';

export function studioTheme( dark: boolean ): Theme {
	const base = dark ? DarkTheme : DefaultTheme;
	return {
		...base,
		colors: dark
			? {
					primary: '#a5b4ff',
					background: '#1c1c1c',
					card: '#262626',
					text: '#f5f5f5',
					border: '#494949',
					notification: '#ff9999',
			  }
			: {
					primary: '#304ed6',
					background: '#f5f5f5',
					card: '#fff',
					text: '#262626',
					border: '#d9d9d9',
					notification: '#ae2527',
			  },
	};
}
