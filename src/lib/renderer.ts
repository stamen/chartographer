import type { FeatureCollection } from 'geojson';
import type { Map as MaplibreMap } from 'maplibre-gl';
import type { RendererKind } from './styleValidation';

// ---------------------------------------------------------------------------
// Shared map renderer
//
// Each page (fills, lines) uses one RenderQueue — a single hidden map
// (MapLibre or Mapbox GL, per the job's `renderer` — see styleValidation.ts)
// with preserveDrawingBuffer:true. Layers are rendered sequentially:
// swap the style layer, wait for idle, capture canvas.toDataURL(), resolve.
//
// This keeps the WebGL context count to one per page regardless of how many
// layers the loaded style contains.
//
// Canvases render with a transparent background wherever nothing is drawn
// (there's no background/backdrop layer here) — the shared background swatch
// behind the whole bar list (see BackgroundSwatch.svelte) shows through those
// gaps, rather than every bar baking its own copy of it into its own capture.
// ---------------------------------------------------------------------------

interface RenderJob {
	layerId: string;
	layerType: 'fill' | 'line' | 'symbol';
	paint: Record<string, unknown>;
	layout: Record<string, unknown>;
	geojson: FeatureCollection;
	// Only meaningful for symbol layers — text-font/icon-image need these to
	// resolve real glyphs/sprite icons. Undefined for fill/line jobs.
	glyphs?: string;
	sprite?: string;
	renderer: RendererKind;
	// Only used by the Mapbox renderer (resolves mapbox:// URLs).
	accessToken?: string | null;
	width: number;
	height: number;
	resolve: (dataUrl: string) => void;
	reject: (err: Error) => void;
}

// "Cross-faded" paint properties (line-dasharray, *-pattern) maintain their
// own atlas/texture state behind the scenes. Toggling one of these between a
// data-driven expression and a plain/absent value on the SAME live layer
// permanently corrupts that layer's render state in MapLibre: every
// subsequent frame throws deep inside a uniform setter and 'idle' never
// fires again, hanging that render job (and every job queued behind it)
// forever. Recreating the layer (remove + add) avoids this. We don't do that
// for every job — see the comment at the mutate-in-place branch below — only
// when one of these properties is actually changing shape.
const CROSS_FADED_PAINT_PROPS = [
	'line-dasharray',
	'line-pattern',
	'fill-pattern',
	'fill-extrusion-pattern'
];

function isExpressionValue(value: unknown): boolean {
	return Array.isArray(value) && typeof value[0] === 'string';
}

/** Whether any of `keys` switches between expression and plain/absent. */
function changesShape(
	keys: Iterable<string>,
	prev: Record<string, unknown>,
	next: Record<string, unknown>
): boolean {
	for (const key of keys) {
		if (isExpressionValue(prev[key]) !== isExpressionValue(next[key])) return true;
	}
	return false;
}

export class RenderQueue {
	private queue: (RenderJob & { priority: boolean })[] = [];
	private busy = false;
	// Typed as MapLibre's Map for both renderers — every method used here
	// exists with the same signature on Mapbox GL's Map too.
	private map: MaplibreMap | null = null;
	private container: HTMLDivElement | null = null;
	private mapWidth = 0;
	private mapHeight = 0;
	private prevPaint: Record<string, unknown> = {};
	private prevLayout: Record<string, unknown> = {};
	// Map-level settings: changing any of these rebuilds the map from
	// scratch (they only change when a different style or token is loaded,
	// so this is rare and cheaper than per-renderer in-place update paths).
	private mapKey: string | null = null;

	/**
	 * Queue a render. `priority` jobs (e.g. a layer the user just expanded)
	 * go ahead of every normal job, but stay in order among themselves.
	 */
	enqueue(job: Omit<RenderJob, 'resolve' | 'reject'>, priority = false): Promise<string> {
		return new Promise((resolve, reject) => {
			const entry = { ...job, resolve, reject, priority };
			if (priority) {
				const firstNormal = this.queue.findIndex((queued) => !queued.priority);
				this.queue.splice(firstNormal === -1 ? this.queue.length : firstNormal, 0, entry);
			} else {
				this.queue.push(entry);
			}
			if (!this.busy) this.drain();
		});
	}

	private async drain() {
		this.busy = true;
		while (this.queue.length > 0) {
			const job = this.queue.shift()!;
			try {
				const url = await this.renderOne(job);
				job.resolve(url);
			} catch (err) {
				job.reject(err instanceof Error ? err : new Error(String(err)));
			}
		}
		this.busy = false;
	}

	private async renderOne(job: RenderJob): Promise<string> {
		const mapKey = JSON.stringify([job.renderer, job.accessToken, job.glyphs, job.sprite]);
		if (this.map && mapKey !== this.mapKey) this.destroy();
		this.mapKey = mapKey;

		const needsResize = job.width !== this.mapWidth || job.height !== this.mapHeight;

		if (!this.map || !this.container) {
			// First use — create the hidden off-screen container and map.
			this.container = document.createElement('div');
			Object.assign(this.container.style, {
				position: 'fixed',
				left: '-99999px',
				top: '0',
				width: `${job.width}px`,
				height: `${job.height}px`,
				visibility: 'hidden'
			});
			document.body.appendChild(this.container);
			this.mapWidth = job.width;
			this.mapHeight = job.height;

			const fitZoom = Math.log2(job.width / 512);

			const style = {
				version: 8 as const,
				// No animated paint changes — every in-place setPaintProperty
				// would otherwise tween over 300ms, and 'idle' waits it out.
				transition: { duration: 0, delay: 0 },
				// Style validation rejects an explicit `undefined` value for
				// these — they must be either a real string or the key absent
				// entirely (fill/line jobs never set them).
				...(job.glyphs !== undefined ? { glyphs: job.glyphs } : {}),
				...(job.sprite !== undefined ? { sprite: job.sprite } : {}),
				sources: {
					'zoom-segments': { type: 'geojson' as const, data: job.geojson }
				},
				layers: [
					{
						id: '__layer__',
						type: job.layerType,
						source: 'zoom-segments',
						layout: job.layout as never,
						paint: job.paint as never
					}
				]
			};

			const common = {
				container: this.container,
				center: [0, 0] as [number, number],
				zoom: fitZoom,
				renderWorldCopies: false,
				interactive: false,
				attributionControl: false as const,
				// No symbol-placement fade-in (300ms by default, on every page,
				// not just symbols) — 'idle' would wait for it to finish.
				// Together with the zero transition above, this cut per-bar
				// render time from ~300–600ms to ~30–40ms with pixel-identical
				// output.
				fadeDuration: 0
			};

			if (job.renderer === 'mapbox') {
				const [{ default: mapboxgl }] = await Promise.all([
					import('mapbox-gl'),
					// Only to silence Mapbox GL's "missing CSS" console warning —
					// these maps are hidden, so the styles themselves don't matter.
					import('mapbox-gl/dist/mapbox-gl.css')
				]);
				this.map = new mapboxgl.Map({
					...common,
					style: style as never,
					accessToken: job.accessToken ?? undefined,
					// Mapbox GL v3 defaults to a globe at low zooms — our
					// synthetic geometry is laid out in flat Web Mercator.
					projection: 'mercator',
					// Required for toDataURL() after the frame.
					preserveDrawingBuffer: true
				}) as unknown as MaplibreMap;
			} else {
				const maplibre = await import('maplibre-gl');
				this.map = new maplibre.Map({
					...common,
					style: style as never,
					// preserveDrawingBuffer is required for toDataURL() after the frame.
					// In MapLibre v5 this moved under canvasContextAttributes.
					canvasContextAttributes: { preserveDrawingBuffer: true }
				});
			}

			await new Promise<void>((res, rej) => {
				this.map!.once('load', () => res());
				this.map!.once('error', (e) => rej(e.error ?? new Error('map load error')));
			});
		} else {
			// Subsequent use — update the existing map in place.
			if (needsResize) {
				this.container.style.width = `${job.width}px`;
				this.container.style.height = `${job.height}px`;
				this.mapWidth = job.width;
				this.mapHeight = job.height;
				this.map.resize();
			}

			// Update the GeoJSON source data (same for all layers of a type,
			// but we pass it through to keep the API simple).
			(this.map.getSource('zoom-segments') as import('maplibre-gl').GeoJSONSource).setData(
				job.geojson
			);

			// A previous job's layer can be missing entirely — the renderer
			// refuses to add a layer whose paint/layout fails its validation
			// (e.g. Mapbox rejecting a zoom-rewritten fill-translate). Updating
			// it in place would then silently draw nothing for every later job.
			const layerMissing = !this.map.getLayer('__layer__');

			// Mapbox GL has the CROSS_FADED_PAINT_PROPS problem for EVERY
			// property: switching e.g. fill-color from a data-driven
			// expression to a constant in place leaves a stale uniform binder,
			// and the next frame throws reading an undefined color. So there,
			// any property changing shape forces a recreate.
			const needsRecreate =
				layerMissing ||
				(job.renderer === 'mapbox'
					? changesShape(
							new Set([...Object.keys(this.prevPaint), ...Object.keys(job.paint)]),
							this.prevPaint,
							job.paint
						) ||
						changesShape(
							new Set([...Object.keys(this.prevLayout), ...Object.keys(job.layout)]),
							this.prevLayout,
							job.layout
						)
					: changesShape(CROSS_FADED_PAINT_PROPS, this.prevPaint, job.paint));

			if (needsRecreate) {
				// Let the setData() mutation above fully settle before tearing
				// down the layer — recreating it while a source reload is
				// still in flight is what causes a rare, non-fatal,
				// self-recovering console error here.
				await this.waitIdle();

				// See CROSS_FADED_PAINT_PROPS above — mutating in place here
				// permanently corrupts this layer's render state.
				if (!layerMissing) this.map.removeLayer('__layer__');
				this.map.addLayer({
					id: '__layer__',
					type: job.layerType,
					source: 'zoom-segments',
					layout: job.layout,
					paint: job.paint
				} as Parameters<typeof this.map.addLayer>[0]);
			} else {
				// Mutate the existing layer's paint/layout in place rather
				// than remove+add — removing the layer destroys its bucket
				// mid-frame, and a render already queued by setData()/
				// setPaintProperty() above can fire against the half-torn-
				// down layer, throwing deep inside MapLibre's uniform
				// setters (undefined color arrays).
				const paintKeys = new Set(Object.keys(job.paint));
				for (const key of Object.keys(this.prevPaint)) {
					if (!paintKeys.has(key)) this.map.setPaintProperty('__layer__', key, undefined);
				}
				for (const [key, value] of Object.entries(job.paint)) {
					this.map.setPaintProperty('__layer__', key, value);
				}

				const layoutKeys = new Set(Object.keys(job.layout));
				for (const key of Object.keys(this.prevLayout)) {
					if (!layoutKeys.has(key)) this.map.setLayoutProperty('__layer__', key, undefined);
				}
				for (const [key, value] of Object.entries(job.layout)) {
					this.map.setLayoutProperty('__layer__', key, value);
				}
			}

			// Fit zoom in case width changed.
			if (needsResize) {
				const fitZoom = Math.log2(job.width / 512);
				this.map.setZoom(fitZoom);
			}
		}

		this.prevPaint = job.paint;
		this.prevLayout = job.layout;

		await this.waitIdle();

		return this.map!.getCanvas().toDataURL();
	}

	private waitIdle(): Promise<void> {
		return new Promise<void>((res, rej) => {
			const onError = (e: { error?: Error }) => rej(e.error ?? new Error('render error'));
			this.map!.once('idle', () => {
				this.map!.off('error', onError);
				res();
			});
			this.map!.once('error', onError);
			// Guarantee a fresh frame (and so a fresh 'idle') after the
			// listeners above exist. Mapbox GL fires 'load' and 'idle'
			// back-to-back in the same frame, so after awaiting 'load' the
			// initial 'idle' has already passed — without this we'd wait on
			// it forever.
			this.map!.triggerRepaint();
		});
	}

	destroy() {
		this.map?.remove();
		this.container?.remove();
		this.map = null;
		this.container = null;
		this.mapKey = null;
		this.prevPaint = {};
		this.prevLayout = {};
		this.mapWidth = 0;
		this.mapHeight = 0;
	}
}
