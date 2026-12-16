import interFont from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline';
import studioIcon from '@studio/ds/studio-icon/light.svg?raw';
import { __ } from '@wordpress/i18n';

export interface SignInPageOptions {
	// Where the user goes back to once signed in: a terminal, or the Studio tab that opened this one.
	returnTo: 'terminal' | 'app';
}

// What `/api/auth/login` receives from the page: the token from the redirect's fragment, the
// error WordPress.com sent instead, and the `state` the sign-in started with.
export interface SignInPageRequest {
	token: string | null;
	error: string | null;
	auth_attempt_id: string | null;
}

export const SIGN_IN_PAGE_ENDPOINT = '/api/auth/login';

const json = ( value: unknown ) => JSON.stringify( value ).replace( /</g, '\\u003c' );

// Styled after wordpress.studio: its palette, type scale, wordmark and left-aligned hero.
const STYLES = ( iconMask: string ) => `
@font-face{font-family:Inter;font-style:normal;font-weight:100 900;font-display:swap;src:url(${ interFont }) format('woff2')}
:root{color-scheme:light dark;--color-bg:#0e0e0e;--color-text:#ebebeb;--color-muted:#848484;--color-strong:#fff;--gutter:clamp(20px,4vw,64px);--block-gap:clamp(48px,2.4rem + 3.3vw,88px)}
@media (prefers-color-scheme:light){:root{--color-bg:#fdfcfc;--color-text:#000;--color-muted:#777169;--color-strong:#000}}
*{box-sizing:border-box}
html,body{margin:0}
body{min-height:100vh;background:var(--color-bg);color:var(--color-text);font:400 16px/1.55 Inter,ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-synthesis:none}
.page{max-width:1540px;margin:0 auto;padding:0 var(--gutter)}
header{display:flex;align-items:center;height:52px;margin-top:16px}
.logo{display:flex;align-items:center;gap:9px;font-weight:500;font-size:18px;line-height:28px;letter-spacing:-0.04em}
.mark{position:relative;width:28px;height:28px;flex:none;border-radius:6px;background:var(--color-strong)}
.mark::after{content:"";position:absolute;inset:0;background:var(--color-bg);-webkit-mask:url("${ iconMask }") center/contain no-repeat;mask:url("${ iconMask }") center/contain no-repeat}
main{padding:var(--block-gap) 0}
h1{margin:0;max-width:20em;font-weight:400;font-size:clamp(1.75rem,1.5rem + 1.111vw,2.5rem);line-height:1.22;letter-spacing:-0.04em;text-wrap:balance}
main p{margin:16px 0 0;max-width:29em;font-size:24px;line-height:1.4;color:var(--color-muted);text-wrap:pretty}
@media (max-width:600px){h1{font-size:1.625rem}.logo{font-size:1rem}}
`;

/**
 * The page WordPress.com sends the browser back to after the user approves access, served on this
 * computer. The token is in the URL fragment, which never reaches a server, so the page reads it
 * and posts it to `SIGN_IN_PAGE_ENDPOINT` on the same origin. A tab that Studio opened is told the
 * outcome and closes.
 */
export function getSignInCallbackPage( { returnTo }: SignInPageOptions ): string {
	const strings = {
		title: __( 'WordPress Studio' ),
		working: __( 'Logging you in…' ),
		workingDetail: __( 'This takes a moment.' ),
		done: __( 'You’re logged in.' ),
		doneDetail:
			returnTo === 'terminal'
				? __( 'You can close this tab and go back to your terminal.' )
				: __( 'You can close this tab and go back to WordPress Studio.' ),
		failed: __( 'Login failed.' ),
		failedDetail:
			returnTo === 'terminal'
				? __( 'Go back to your terminal and run `studio auth login` again.' )
				: __( 'Go back to WordPress Studio and try again.' ),
	};
	const iconMask = `data:image/svg+xml,${ encodeURIComponent( studioIcon ) }`;
	return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${ strings.title }</title>
<style>${ STYLES( iconMask ) }</style></head>
<body><div class="page">
<header><div class="logo"><span class="mark" aria-hidden="true"></span>WordPress Studio</div></header>
<main aria-live="polite"><h1 id="title"></h1><p id="detail"></p></main>
</div><script>
(function(){
	var strings=${ json( strings ) };
	function show(state){
		document.getElementById('title').textContent=strings[state];
		document.getElementById('detail').textContent=strings[state+'Detail'];
		document.title=strings[state]+' · '+strings.title;
	}
	show('working');
	var params=new URLSearchParams(location.hash.slice(1));
	var attempt=params.get('state');
	history.replaceState(null,'',location.pathname);
	function notify(type,message){try{if(window.opener){window.opener.postMessage({type:type,message:message,auth_attempt_id:attempt},location.origin);}}catch(e){}}
	fetch(${ json(
		SIGN_IN_PAGE_ENDPOINT
	) },{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:params.get('access_token'),error:params.get('error'),auth_attempt_id:attempt})})
		.then(function(r){if(!r.ok){throw new Error('Token could not be validated');}})
		.then(function(){show('done');notify('studio-auth-success');if(window.opener){setTimeout(function(){window.close();},800);}})
		.catch(function(e){show('failed');notify('studio-auth-error',e.message);});
})();
</script></body></html>`;
}
