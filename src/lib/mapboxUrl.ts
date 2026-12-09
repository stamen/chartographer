// ---------------------------------------------------------------------------
// mapbox:// URL helpers
//
// Mapbox styles reference their sprite and glyphs with account-scoped
// shorthand URLs (mapbox://sprites/..., mapbox://fonts/...) that only Mapbox
// GL JS knows how to resolve. We hand those through to Mapbox GL untouched
// when rendering — these helpers exist for everything else that needs a
// real https URL: probing whether the resources are reachable at all (see
// resourceCheck.ts) and the sprite viewer.
// ---------------------------------------------------------------------------

const API = 'https://api.mapbox.com';

/**
 * Asks Mapbox whether a token is valid. An invalid token makes Mapbox GL
 * revoke auth and stop rendering entirely, so this is checked before any
 * render. Network failures count as "unknown" (null) rather than invalid.
 */
export async function validateMapboxToken(token: string): Promise<boolean | null> {
	try {
		const res = await fetch(`${API}/tokens/v2?access_token=${encodeURIComponent(token)}`);
		const body = (await res.json()) as { code?: string };
		return body.code === 'TokenValid';
	} catch {
		return null;
	}
}

export function isMapboxUrl(url: string): boolean {
	return url.startsWith('mapbox://');
}

function withToken(url: string, token: string | null): string {
	if (!token) return url;
	const u = new URL(url);
	u.searchParams.set('access_token', token);
	return u.toString();
}

/**
 * Resolves a sprite base URL (no extension) to a fetchable https base.
 *   mapbox://sprites/{user}/{style}[/{hash}]
 *     → https://api.mapbox.com/styles/v1/{user}/{style}[/{hash}]/sprite?access_token=…
 * Non-mapbox URLs are returned unchanged.
 */
export function resolveSpriteUrl(url: string, token: string | null): string {
	if (!isMapboxUrl(url)) return url;
	const path = url.slice('mapbox://sprites/'.length);
	return withToken(`${API}/styles/v1/${path}/sprite`, token);
}

/**
 * Resolves a glyphs URL template to a fetchable https template — the
 * {fontstack}/{range} placeholders are left intact.
 *   mapbox://fonts/{user}/{fontstack}/{range}.pbf
 *     → https://api.mapbox.com/fonts/v1/{user}/{fontstack}/{range}.pbf?access_token=…
 * Non-mapbox URLs are returned unchanged.
 */
export function resolveGlyphsUrl(url: string, token: string | null): string {
	if (!isMapboxUrl(url)) return url;
	const path = url.slice('mapbox://fonts/'.length);
	// Keep the placeholders' braces readable — URL() would percent-encode them.
	return withToken(`${API}/fonts/v1/${path}`, token)
		.replace('%7Bfontstack%7D', '{fontstack}')
		.replace('%7Brange%7D', '{range}');
}

/**
 * Appends `suffix` (e.g. ".json", "@2x.png") to a URL's path rather than its
 * very end — sprite URLs often carry a query string (an access token), and
 * naively appending would corrupt both.
 */
export function appendToPath(url: string, suffix: string): string {
	try {
		const u = new URL(url);
		u.pathname += suffix;
		return u.toString();
	} catch {
		return `${url}${suffix}`;
	}
}
