import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { validate as validateMapbox } from '@mapbox/mapbox-gl-style-spec';

// ---------------------------------------------------------------------------
// Renderer detection
//
// A style is either a MapLibre style or a Mapbox style — never a mix. We
// decide which by validating the RAW style (before migrate() or any of our
// own transforms) against each library's style spec: MapLibre first, since
// it's the default renderer, then Mapbox. If neither accepts it, the style
// is rejected outright.
// ---------------------------------------------------------------------------

export type RendererKind = 'maplibre' | 'mapbox';

export class StyleValidationError extends Error {
	constructor(
		public maplibreErrors: string[],
		public mapboxErrors: string[]
	) {
		super('Style failed both MapLibre and Mapbox validation');
	}
}

/** Validation error messages for a raw style against one renderer's spec. */
export function validateFor(raw: unknown, renderer: RendererKind): string[] {
	const errors =
		renderer === 'maplibre' ? validateStyleMin(raw as never) : validateMapbox(raw as never);
	return errors.map((e) => e.message);
}

export function detectRenderer(raw: unknown): RendererKind {
	const maplibreErrors = validateFor(raw, 'maplibre');
	if (maplibreErrors.length === 0) return 'maplibre';

	const mapboxErrors = validateFor(raw, 'mapbox');
	if (mapboxErrors.length === 0) return 'mapbox';

	throw new StyleValidationError(maplibreErrors, mapboxErrors);
}
