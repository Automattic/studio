import studioIconDark from '@studio/ds/studio-icon/dark.svg?raw';
import studioIconLight from '@studio/ds/studio-icon/light.svg?raw';
import tokens from '@studio/ds/theme/tokens.css?raw';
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
		done: __( 'You’re logged in' ),
		doneDetail:
			returnTo === 'terminal'
				? __( 'You can close this tab and go back to your terminal.' )
				: __( 'You can close this tab and go back to WordPress Studio.' ),
		failed: __( 'Login failed' ),
		failedDetail:
			returnTo === 'terminal'
				? __( 'Go back to your terminal and run `studio auth login` again.' )
				: __( 'Go back to WordPress Studio and try again.' ),
	};
	return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${ strings.title }</title>
<style>
${ tokens }
html,body{height:100%;margin:0}
body{background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:var(--text-base);line-height:1.5;-webkit-font-smoothing:antialiased}
main{display:flex;flex-direction:column;align-items:center;gap:12px;max-width:360px;margin:0 auto;padding:28vh 32px 32px;text-align:center}
.logo{width:64px;height:64px;border-radius:24%;margin-bottom:8px;background:var(--surface-0);box-shadow:0 0 0 1px var(--border),var(--shadow-preview)}
.logo span,.logo svg{display:block;width:100%;height:100%}
[data-color-scheme='dark'] .logo .light,:root:not([data-color-scheme='dark']) .logo .dark{display:none}
h1{margin:0;font-size:var(--text-xl);font-weight:var(--font-weight-semibold,600)}
p{margin:0;color:var(--muted-foreground)}
</style></head>
<body><main aria-live="polite">
<div class="logo" aria-hidden="true"><span class="light">${ studioIconLight }</span><span class="dark">${ studioIconDark }</span></div>
<h1 id="title"></h1><p id="detail"></p>
</main><script>
(function(){
	var strings=${ json( strings ) };
	var scheme=window.matchMedia('(prefers-color-scheme: dark)');
	function applyScheme(){document.documentElement.setAttribute('data-color-scheme',scheme.matches?'dark':'light');}
	applyScheme();
	if(scheme.addEventListener){scheme.addEventListener('change',applyScheme);}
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
