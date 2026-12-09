import type { StyleSpecification } from 'maplibre-gl';
import type { RendererKind } from './styleValidation';
import { appendToPath, isMapboxUrl, resolveGlyphsUrl, resolveSpriteUrl } from './mapboxUrl';

// ---------------------------------------------------------------------------
// Sprite / glyphs pre-flight check
//
// Before rendering anything, probe the style's sprite and glyphs URLs once.
// Anything unreachable gets stripped from the style (see styleStore) and the
// user is warned — rather than letting each render discover the failure
// through the renderer's error events.
//
// Only reachability is checked: sprite.json, and the 0-255 glyph range of the
// first text-font stack the style uses. Other font stacks could still fail
// individually.
// ---------------------------------------------------------------------------

// Both style specs' default text-font.
const DEFAULT_FONTSTACK = ['Open Sans Regular', 'Arial Unicode MS Regular'];

export interface ResourceCheckResult {
	/** null when the style has no (string) sprite to check. */
	spriteOk: boolean | null;
	/** null when the style has no glyphs URL, or no layer that draws text. */
	glyphsOk: boolean | null;
}

async function reachable(url: string): Promise<boolean> {
	try {
		const res = await fetch(url);
		return res.ok;
	} catch {
		return false;
	}
}

/** The first literal text-font stack used by a layer that actually draws text. */
function firstFontstack(style: StyleSpecification): string[] | null {
	let sawText = false;
	for (const layer of style.layers) {
		if (layer.type !== 'symbol' || !layer.layout?.['text-field']) continue;
		sawText = true;
		const font = layer.layout['text-font'];
		if (Array.isArray(font) && font.every((f) => typeof f === 'string')) {
			return font as string[];
		}
	}
	return sawText ? DEFAULT_FONTSTACK : null;
}

/**
 * mapbox:// URLs are only resolvable when rendering with Mapbox — MapLibre
 * can't load them, so they count as unreachable there without fetching.
 */
function resolvable(url: string, renderer: RendererKind): boolean {
	return !isMapboxUrl(url) || renderer === 'mapbox';
}

async function checkSprite(
	sprite: string,
	renderer: RendererKind,
	token: string | null
): Promise<boolean> {
	if (!resolvable(sprite, renderer)) return false;
	return reachable(appendToPath(resolveSpriteUrl(sprite, token), '.json'));
}

async function checkGlyphs(
	glyphs: string,
	fontstack: string[],
	renderer: RendererKind,
	token: string | null
): Promise<boolean> {
	if (!resolvable(glyphs, renderer)) return false;
	const url = resolveGlyphsUrl(glyphs, token)
		.replace('{fontstack}', fontstack.map(encodeURIComponent).join(','))
		.replace('{range}', '0-255');
	return reachable(url);
}

export async function checkResources(
	style: StyleSpecification,
	renderer: RendererKind,
	token: string | null
): Promise<ResourceCheckResult> {
	const sprite = typeof style.sprite === 'string' ? style.sprite : null;
	const fontstack = firstFontstack(style);

	const [spriteOk, glyphsOk] = await Promise.all([
		sprite ? checkSprite(sprite, renderer, token) : null,
		style.glyphs && fontstack ? checkGlyphs(style.glyphs, fontstack, renderer, token) : null
	]);

	return { spriteOk, glyphsOk };
}
