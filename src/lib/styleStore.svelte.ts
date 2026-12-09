import { migrate } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from 'maplibre-gl';
import { collectDataFields, type DataFieldsByType, type DataFieldValue } from './dataFieldCollector';
import { detectRenderer, validateFor, type RendererKind } from './styleValidation';
import { checkResources } from './resourceCheck';
import { validateMapboxToken } from './mapboxUrl';

/** User-chosen override values, grouped by layer type then field name. A
 * field absent from a type's map means "use the fallback" (no override). */
export type DataConfigByType = Record<string, Record<string, DataFieldValue>>;

/**
 * Where a loaded style is in its pre-render setup:
 *  - needs-token: Mapbox style, waiting for the user to enter an access token
 *  - checking:    probing the sprite/glyphs URLs (see resourceCheck.ts)
 *  - ready:       safe to render
 */
export type StylePhase = 'needs-token' | 'checking' | 'ready';

const TOKEN_HASH_KEY = 'token';

function readTokenFromHash(): string | null {
	if (typeof location === 'undefined') return null;
	return new URLSearchParams(location.hash.slice(1)).get(TOKEN_HASH_KEY);
}

// ---------------------------------------------------------------------------
// Global reactive state for the currently loaded Mapbox / Maplibre style.
//
// Svelte 5 rune-based state in a .svelte.ts module is shared across all
// components that import it — mutations trigger reactive updates everywhere.
// ---------------------------------------------------------------------------

class StyleStore {
	/** The parsed style object, or null when nothing has been loaded yet. */
	current = $state<StyleSpecification | null>(null);

	/** Which library renders the current style — see styleValidation.ts.
	 * Starts as the validated choice; the user can override it. */
	renderer = $state<RendererKind>('maplibre');

	/** The renderer validation picked for the current style. */
	detectedRenderer = $state<RendererKind>('maplibre');

	/** Mapbox access token. Mirrored into the URL hash (#token=…) so it
	 * survives reloads and can be shared; a token already in the hash at
	 * startup is used without prompting. */
	mapboxToken = $state<string | null>(readTokenFromHash());

	phase = $state<StylePhase>('ready');

	/** Why the last token was rejected, shown on the token prompt. */
	tokenError = $state<string | null>(null);

	/** User-facing notices about resources stripped from the style. */
	warnings = $state<string[]>([]);

	/** Every match/case-branch value the style references, grouped by layer type. */
	dataFields = $state<DataFieldsByType>({});

	/** The user's currently selected override per layer type/field. */
	dataConfig = $state<DataConfigByType>({});

	// Guards against a slow resource check for a previous style (or token)
	// landing after a newer one has started.
	private checkGeneration = 0;

	// The style as loaded — raw (for validation) and migrated, before any
	// sprite/glyphs stripping — so switching renderers can start over.
	private loadedRaw: StyleSpecification | null = null;
	private loadedMigrated: StyleSpecification | null = null;

	/** Set (or clear, when value is null) the override for one field on one layer type. */
	setDataConfigValue(layerType: string, field: string, value: DataFieldValue | null) {
		if (value === null) {
			delete this.dataConfig[layerType]?.[field];
			return;
		}
		(this.dataConfig[layerType] ??= {})[field] = value;
	}

	/**
	 * Parse and store a style from a raw JSON string (e.g. from a dropped file).
	 * Throws a StyleValidationError when neither MapLibre nor Mapbox accepts it.
	 */
	loadFromJSON(json: string) {
		const raw = JSON.parse(json) as StyleSpecification;

		// Validate before any transform — the renderer is chosen from the
		// style exactly as authored.
		const renderer = detectRenderer(raw);

		// Run the style through the MapLibre migrator before storing it.
		// Many real-world styles (especially older Mapbox ones) still use the
		// legacy "function" syntax — { base, stops } objects — instead of the
		// modern expression syntax. Our expression rewriter only understands
		// arrays, so it silently passes legacy functions through without
		// rewriting the zoom references.
		//
		// migrate() converts every { base, stops } function to the equivalent
		// ["interpolate", ["zoom"], ...] expression, giving our rewriter a
		// consistent tree to walk regardless of how old the source style is.
		// migrate() mutates its argument — validate-time `raw` is kept intact
		// for re-validation when the user switches renderers.
		const migrated = migrate(structuredClone(raw)) as StyleSpecification;
		this.loadedRaw = raw;
		this.loadedMigrated = migrated;
		this.detectedRenderer = renderer;
		this.dataConfig = {};
		this.prepare(renderer);
	}

	/**
	 * Reload the current style in a different renderer — starting again
	 * from the style as loaded (anything stripped for the previous renderer
	 * comes back), and keeping the user's data config.
	 */
	setRenderer(renderer: RendererKind) {
		if (!this.loadedMigrated || renderer === this.renderer) return;
		this.prepare(renderer);
	}

	/** Set up the loaded style for `renderer`: token prompt or resource check. */
	private prepare(renderer: RendererKind) {
		this.checkGeneration++;
		this.renderer = renderer;
		this.tokenError = null;
		this.setStyle(this.loadedMigrated!);

		// A manual override can pick a renderer the style didn't validate for.
		const errors = renderer === this.detectedRenderer ? [] : validateFor(this.loadedRaw, renderer);
		this.baseWarnings =
			errors.length > 0
				? [
						`This style failed ${renderer === 'mapbox' ? 'Mapbox' : 'MapLibre'} validation ` +
							`(${errors.length} error${errors.length === 1 ? '' : 's'}, e.g. ${errors[0]}) — ` +
							`some layers may not render.`
					]
				: [];
		this.warnings = this.baseWarnings;

		if (renderer === 'mapbox' && !this.mapboxToken) {
			this.phase = 'needs-token';
		} else {
			void this.runResourceCheck();
		}
	}

	// Warnings from prepare() that resource-check warnings are appended to.
	private baseWarnings: string[] = [];

	/** Store the user's Mapbox token and continue setting up the style. */
	setMapboxToken(token: string) {
		this.mapboxToken = token.trim() || null;
		this.tokenError = null;
		if (this.current && this.phase === 'needs-token' && this.mapboxToken) {
			void this.runResourceCheck();
		}
	}

	/** Discard the currently loaded style and return to the drop-zone screen. */
	clear() {
		this.checkGeneration++;
		this.current = null;
		this.loadedRaw = null;
		this.loadedMigrated = null;
		this.renderer = 'maplibre';
		this.detectedRenderer = 'maplibre';
		this.phase = 'ready';
		this.tokenError = null;
		this.warnings = [];
		this.dataFields = {};
		this.dataConfig = {};
	}

	private setStyle(style: StyleSpecification) {
		this.current = style;
		this.dataFields = collectDataFields(style);
	}

	private async runResourceCheck() {
		const style = this.current;
		if (!style) return;
		const generation = ++this.checkGeneration;
		this.phase = 'checking';

		if (this.renderer === 'mapbox' && this.mapboxToken) {
			const valid = await validateMapboxToken(this.mapboxToken);
			if (generation !== this.checkGeneration) return;
			if (valid === false) {
				this.tokenError = 'Mapbox rejected that token. Check it and try again.';
				this.mapboxToken = null;
				this.phase = 'needs-token';
				return;
			}
		}

		const { spriteOk, glyphsOk } = await checkResources(style, this.renderer, this.mapboxToken);
		if (generation !== this.checkGeneration) return;

		const warnings = [...this.baseWarnings];
		let next = style;

		if (spriteOk === false) {
			next = { ...next };
			delete next.sprite;
			warnings.push(`Sprite couldn't be loaded (${style.sprite}) — icons are not shown.`);
		}

		if (glyphsOk === false) {
			// Both renderers reject text-field without a glyphs URL, so text
			// goes too — symbol layers render their icons only.
			next = {
				...next,
				layers: next.layers.map((layer) => {
					if (layer.type !== 'symbol' || !layer.layout?.['text-field']) return layer;
					const layout = { ...layer.layout };
					delete layout['text-field'];
					return { ...layer, layout };
				})
			};
			delete next.glyphs;
			warnings.push(`Fonts couldn't be loaded (${style.glyphs}) — text is not shown.`);
		}

		if (next !== style) this.setStyle(next);
		this.warnings = warnings;
		this.phase = 'ready';
	}
}

export const styleStore = new StyleStore();
